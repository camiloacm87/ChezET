package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"
)

func TestCheckersRequiresCaptureAndDeclaresWinner(t *testing.T) {
	s := &checkersState{Board: make([]int, 64), Turn: 0, ChainFrom: -1}
	s.Board[40], s.Board[33], s.Board[44] = 1, -1, 1
	g := &Game{GameType: "checkers", Checkers: s}
	if err := makeCheckersMove(g, 0, 44, 35); err == nil {
		t.Fatal("se permitió una jugada normal cuando había una captura")
	}
	if err := makeCheckersMove(g, 0, 40, 26); err != nil {
		t.Fatalf("captura obligatoria rechazada: %v", err)
	}
	if g.Result != "winner:0" {
		t.Fatalf("resultado tras capturar la última ficha: %q", g.Result)
	}
}

func TestGolpeadoDealsAndHidesOpponentsHands(t *testing.T) {
	for _, players := range []int{2, 4, 8} {
		s := newGolpeadoState(players)
		if len(s.Hands[0]) != 8 {
			t.Fatalf("%d jugadores: mano inicial del repartidor = %d, esperadas 8", players, len(s.Hands[0]))
		}
		for i := 1; i < players; i++ {
			if len(s.Hands[i]) != 7 {
				t.Fatalf("%d jugadores: mano inicial de jugador %d = %d, esperadas 7", players, i, len(s.Hands[i]))
			}
		}
		view := cardGameView(s, 1)
		if len(view["hand"].([]card)) != 7 {
			t.Fatalf("%d jugadores: mano privada incorrecta", players)
		}
		if _, ok := view["deck"]; ok {
			t.Fatal("se expuso el mazo a los jugadores")
		}
	}
}

func TestGolpeadoHitDoublesStrikerIfNotLowest(t *testing.T) {
	s := &cardGameState{
		Kind: "golpeado", Turn: 0, HitAllowed: true,
		Hands: [][]card{
			{{ID: 1, Rank: "5"}},
			{{ID: 2, Rank: "2"}},
		},
	}
	g := &Game{Cards: s}
	if err := makeCardAction(g, 0, "hit", 0, "", nil, -1, false); err != nil {
		t.Fatalf("golpeo rechazado: %v", err)
	}
	if g.Result != "winner:1" || s.Scores[0] != 10 || s.Scores[1] != 2 {
		t.Fatalf("resultado/puntajes inesperados: result=%q scores=%v", g.Result, s.Scores)
	}
}

func TestUnoMissedCallCanBeCaught(t *testing.T) {
	s := &cardGameState{
		Kind: "uno", Turn: 0, Direction: 1, UnoOwed: -1,
		Hands: [][]card{
			{{ID: 1, Color: "red", Rank: "5"}, {ID: 2, Color: "blue", Rank: "4"}},
			{{ID: 3, Color: "green", Rank: "6"}},
		},
		Discard: []card{{ID: 4, Color: "yellow", Rank: "5"}},
		Deck:    []card{{ID: 5, Color: "red", Rank: "2"}, {ID: 6, Color: "blue", Rank: "8"}},
	}
	g := &Game{Cards: s}
	if err := makeCardAction(g, 0, "play", 1, "", nil, -1, false); err != nil {
		t.Fatalf("jugada legal rechazada: %v", err)
	}
	if s.UnoOwed != 0 || s.Turn != 1 {
		t.Fatalf("no se registró la oportunidad de reclamar UNO: owed=%d turn=%d", s.UnoOwed, s.Turn)
	}
	if err := makeCardAction(g, 1, "catch", 0, "", nil, -1, false); err != nil {
		t.Fatalf("reclamo de UNO rechazado: %v", err)
	}
	if len(s.Hands[0]) != 3 || s.UnoOwed != -1 || s.Turn != 1 {
		t.Fatalf("penalización incorrecta: mano=%d owed=%d turn=%d", len(s.Hands[0]), s.UnoOwed, s.Turn)
	}
}

func TestCardGameLobbyStartsWithTwoOrMorePlayers(t *testing.T) {
	lan := freePort(t)
	local, err := Start(lan)
	if err != nil {
		t.Fatal(err)
	}
	hostTok := post(t, local+"api/create", map[string]any{"name": "Ana", "gameType": "uno"})["token"].(string)
	lanURL := fmt.Sprintf("http://127.0.0.1:%d/", lan)
	current.mu.Lock()
	if current.game.Started || len(current.game.ExtraPlayers) != 1 {
		t.Fatal("la sala debe empezar con el anfitrión y sin iniciar")
	}
	current.mu.Unlock()
	for _, name := range []string{"Luis", "Eva"} {
		post(t, lanURL+"api/join", map[string]string{"name": name})
	}
	b, _ := json.Marshal(map[string]string{"token": hostTok, "type": "start"})
	resp, err := http.Post(local+"api/action", "application/json", bytes.NewReader(b))
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("iniciar con 3 jugadores falló: %v %v", err, resp)
	}
	current.mu.Lock()
	ok := current.game.Started && len(current.game.Cards.Hands) == 3
	current.mu.Unlock()
	if !ok {
		t.Fatal("la partida debe iniciar con 3 manos")
	}
	Shutdown()
}

func TestAutoCardTurnOnTimeout(t *testing.T) {
	g := &Game{Cards: newUnoState(3)}
	before := len(g.Cards.Hands[0])
	autoCardTurn(g)
	if g.Cards.Turn != 1 || len(g.Cards.Hands[0]) != before+1 {
		t.Fatalf("UNO: turno=%d cartas=%d", g.Cards.Turn, len(g.Cards.Hands[0]))
	}
	g = &Game{Cards: newGolpeadoState(3)}
	autoCardTurn(g) // el jugador 0 descarta para abrir
	if g.Cards.Turn != 1 || g.Cards.Opening || len(g.Cards.Hands[0]) != 7 {
		t.Fatalf("Golpeado apertura: turno=%d cartas=%d", g.Cards.Turn, len(g.Cards.Hands[0]))
	}
	autoCardTurn(g) // el jugador 1 roba y descarta
	if g.Cards.Turn != 2 || len(g.Cards.Hands[1]) != 7 {
		t.Fatalf("Golpeado turno: turno=%d cartas=%d", g.Cards.Turn, len(g.Cards.Hands[1]))
	}
}

func TestCheckersClockExpiryAwardsOpponent(t *testing.T) {
	s := &Server{}
	g := &Game{GameType: "checkers", Checkers: newCheckersState(), TimeMode: "per-move",
		TimeLimit: time.Second, Remaining: [2]time.Duration{time.Second, time.Second},
		TurnStarted: time.Now().Add(-2 * time.Second)}
	g.Checkers.Turn = 1
	if !s.clockExpiredLocked(g) || g.Result != "winner:0" || g.Reason != "Tiempo agotado" {
		t.Fatalf("resultado = %q (%s)", g.Result, g.Reason)
	}
}

func TestRecordCheckersMoveNotation(t *testing.T) {
	g := &Game{}
	recordCheckersMove(g, 44, 35, false, false) // c3 → d4 (fila 5 col 4 = e3?) solo verifica el formato
	recordCheckersMove(g, 17, 26, false, false)
	recordCheckersMove(g, 40, 26, true, false) // captura
	recordCheckersMove(g, 26, 8, true, true)   // continuación de la misma captura
	if len(g.Moves) != 3 || g.Moves[0] != "e3-d4" || g.Moves[1] != "b6-c5" || g.Moves[2] != "a3xc5xa7" {
		t.Fatalf("jugadas = %v", g.Moves)
	}
}

func TestUnoDrawAnytimeThenPlayDrawnOrPass(t *testing.T) {
	s := &cardGameState{
		Kind: "uno", Turn: 0, Direction: 1, UnoOwed: -1,
		Hands: [][]card{
			{{ID: 1, Color: "red", Rank: "5"}, {ID: 2, Color: "blue", Rank: "4"}},
			{{ID: 3, Color: "green", Rank: "6"}, {ID: 7, Color: "green", Rank: "1"}},
		},
		Discard: []card{{ID: 4, Color: "red", Rank: "9"}},
		Deck:    []card{{ID: 5, Color: "red", Rank: "2"}, {ID: 6, Color: "blue", Rank: "8"}},
	}
	g := &Game{Cards: s}
	if err := makeCardAction(g, 0, "draw", 0, "", nil, -1, false); err != nil {
		t.Fatalf("robar con carta jugable debe permitirse: %v", err)
	}
	if err := makeCardAction(g, 0, "play", 1, "", nil, -1, false); err == nil {
		t.Fatal("tras robar solo se puede jugar la carta robada")
	}
	if err := makeCardAction(g, 0, "pass", 0, "", nil, -1, false); err != nil || s.Turn != 1 || s.Drawn {
		t.Fatalf("pasar tras robar: err=%v turno=%d robó=%v", err, s.Turn, s.Drawn)
	}
	if err := makeCardAction(g, 1, "pass", 0, "", nil, -1, false); err == nil {
		t.Fatal("no se puede pasar sin haber robado")
	}
}

func TestUnoEmptyDeckAllowsPassAndAnyoneCanCatch(t *testing.T) {
	s := &cardGameState{
		Kind: "uno", Turn: 0, Direction: 1, UnoOwed: 2,
		Hands: [][]card{
			{{ID: 1, Color: "blue", Rank: "4"}},
			{{ID: 3, Color: "green", Rank: "6"}},
			{{ID: 8, Color: "green", Rank: "7"}},
		},
		Discard: []card{{ID: 4, Color: "red", Rank: "9"}},
		Deck:    []card{{ID: 5, Color: "red", Rank: "2"}, {ID: 6, Color: "blue", Rank: "8"}},
	}
	g := &Game{Cards: s}
	// El jugador 1 (sin turno) pilla al jugador 2.
	if err := makeCardAction(g, 1, "catch", 0, "", nil, -1, false); err != nil || len(s.Hands[2]) != 3 {
		t.Fatalf("pillar fuera de turno: err=%v cartas=%d", err, len(s.Hands[2]))
	}
	if err := makeCardAction(g, 1, "catch", 0, "", nil, -1, false); err == nil {
		t.Fatal("no debe poder pillarse dos veces")
	}
	s.Deck = nil
	if !deckEmpty(s) {
		t.Fatal("el mazo debería estar agotado")
	}
	if err := makeCardAction(g, 0, "pass", 0, "", nil, -1, false); err != nil || s.Turn != 1 {
		t.Fatalf("con el mazo agotado se debe poder pasar: err=%v turno=%d", err, s.Turn)
	}
}

func TestGolpeadoAceHighRunAndEmptyDeck(t *testing.T) {
	c := func(id int, rank, suit string) card { return card{ID: id, Color: suit, Rank: rank} }
	if !validMeld([]card{c(1, "Q", "hearts"), c(2, "K", "hearts"), c(3, "A", "hearts")}) {
		t.Fatal("Q-K-A del mismo palo debe ser válida")
	}
	if !validMeld([]card{c(1, "A", "hearts"), c(2, "2", "hearts"), c(3, "3", "hearts")}) {
		t.Fatal("A-2-3 debe seguir siendo válida")
	}
	if validMeld([]card{c(1, "K", "hearts"), c(2, "A", "hearts"), c(3, "2", "hearts")}) {
		t.Fatal("K-A-2 (dar la vuelta) no debe ser válida")
	}
	s := &cardGameState{Kind: "golpeado", Turn: 0, Direction: 1, UnoOwed: -1,
		Hands:   [][]card{{c(1, "5", "clubs"), c(2, "9", "spades")}, {c(3, "2", "clubs")}},
		Discard: []card{c(4, "7", "hearts")}}
	g := &Game{Cards: s}
	if err := makeCardAction(g, 0, "discard", 1, "", nil, -1, false); err != nil || s.Turn != 1 {
		t.Fatalf("con el mazo agotado se debe poder descartar sin robar: err=%v", err)
	}
}

func TestRemoveCardPlayerKeepsTurnOrder(t *testing.T) {
	mk := func(turn, dir int) *Game {
		hands := make([][]card, 4)
		players := make([]*Player, 4)
		for i := range hands {
			hands[i] = []card{{ID: 10 + i, Color: "red", Rank: "1"}}
			players[i] = &Player{Name: fmt.Sprint("J", i)}
		}
		return &Game{ExtraPlayers: players, Wins: []int{0, 1, 2, 3},
			Cards: &cardGameState{Kind: "uno", Hands: hands, Turn: turn, Direction: dir, UnoOwed: -1,
				Melds: []meld{{Owner: 1}, {Owner: 3}}, Drawn: true}}
	}
	g := mk(2, 1) // le tocaba al 2 y se va: el turno pasa al que lo sigue (ahora índice 2)
	removeCardPlayer(g, 2)
	if g.Cards.Turn != 2 || g.Cards.Drawn || len(g.Cards.Hands) != 3 || g.ExtraPlayers[2].Name != "J3" {
		t.Fatalf("turno=%d robó=%v manos=%d", g.Cards.Turn, g.Cards.Drawn, len(g.Cards.Hands))
	}
	g = mk(2, -1) // sentido inverso: pasa al anterior
	removeCardPlayer(g, 2)
	if g.Cards.Turn != 1 {
		t.Fatalf("sentido inverso: turno=%d", g.Cards.Turn)
	}
	g = mk(3, 1) // se va uno anterior al que tiene el turno: el índice baja
	removeCardPlayer(g, 0)
	if g.Cards.Turn != 2 || g.Wins[0] != 1 || g.Cards.Melds[0].Owner != 0 || g.Cards.Melds[1].Owner != 2 {
		t.Fatalf("turno=%d wins=%v melds=%v", g.Cards.Turn, g.Wins, g.Cards.Melds)
	}
	if len(g.Cards.Deck) != 1 {
		t.Fatal("las cartas de quien sale deben volver al mazo")
	}
}

func TestCheckersCrowningEndsTurnAndNoProgressDraw(t *testing.T) {
	s := &checkersState{Board: make([]int, 64), Turn: 0, ChainFrom: -1}
	// Peón blanco en c3-ish captura hasta la fila 0 y corona; habría otra captura como dama.
	s.Board[17], s.Board[10] = 1, -1 // blanco en fila 2 col 1 captura a la negra en fila 1 col 2 → fila 0 col 3
	s.Board[12] = -1                 // dama blanca coronada podría capturar la de fila 1 col 4 → no debe continuar
	s.Board[63] = -1                 // para que el rival conserve piezas y jugadas
	g := &Game{GameType: "checkers", Checkers: s}
	if err := makeCheckersMove(g, 0, 17, 3); err != nil {
		t.Fatalf("captura con coronación: %v", err)
	}
	if s.Turn != 1 || s.ChainFrom != -1 {
		t.Fatalf("al coronar debe terminar el turno: turno=%d cadena=%d", s.Turn, s.ChainFrom)
	}

	s = &checkersState{Board: make([]int, 64), Turn: 0, ChainFrom: -1, NoProgress: checkersDrawPlies - 1}
	s.Board[56], s.Board[7] = 2, -2 // dos damas
	g = &Game{GameType: "checkers", Checkers: s}
	if err := makeCheckersMove(g, 0, 56, 49); err != nil {
		t.Fatal(err)
	}
	if g.Result != "1/2-1/2" {
		t.Fatalf("debían declararse tablas, resultado=%q", g.Result)
	}
}

func TestCardGameLeaveMidGameNewRoundAndWinByAbandon(t *testing.T) {
	lan := freePort(t)
	local, err := Start(lan)
	if err != nil {
		t.Fatal(err)
	}
	defer Shutdown()
	lanURL := fmt.Sprintf("http://127.0.0.1:%d/", lan)
	host := post(t, local+"api/create", map[string]any{"name": "Ana", "gameType": "uno"})["token"].(string)
	g1 := post(t, lanURL+"api/join", map[string]string{"name": "Luis"})["token"].(string)
	g2 := post(t, lanURL+"api/join", map[string]string{"name": "Eva"})["token"].(string)
	act := func(base, tok, typ string) {
		t.Helper()
		post(t, base+"api/action", map[string]string{"token": tok, "type": typ})
	}
	act(local, host, "start")

	act(lanURL, g1, "leave") // Luis sale: la partida sigue con Ana y Eva
	current.mu.Lock()
	ok := current.game != nil && !current.game.Started == false && len(current.game.ExtraPlayers) == 2 &&
		len(current.game.Cards.Hands) == 2 && current.game.Result == ""
	current.mu.Unlock()
	if !ok {
		t.Fatal("tras salir un jugador la partida debe seguir con 2")
	}

	act(lanURL, g2, "leave") // Eva sale: Ana gana por abandono
	current.mu.Lock()
	res, wins := current.game.Result, append([]int(nil), current.game.Wins...)
	current.mu.Unlock()
	if res != "winner:0" || len(wins) != 1 || wins[0] != 1 {
		t.Fatalf("resultado=%q victorias=%v", res, wins)
	}
	b, _ := json.Marshal(map[string]string{"token": host, "type": "rematch"})
	resp, err := http.Post(local+"api/action", "application/json", bytes.NewReader(b))
	if err != nil || resp.StatusCode != 409 {
		t.Fatalf("otra ronda con un solo jugador debe rechazarse (409): %v %v", err, resp)
	}
}

func TestCardGameNewRoundByHost(t *testing.T) {
	lan := freePort(t)
	local, err := Start(lan)
	if err != nil {
		t.Fatal(err)
	}
	defer Shutdown()
	lanURL := fmt.Sprintf("http://127.0.0.1:%d/", lan)
	host := post(t, local+"api/create", map[string]any{"name": "Ana", "gameType": "golpeado"})["token"].(string)
	guest := post(t, lanURL+"api/join", map[string]string{"name": "Luis"})["token"].(string)
	post(t, local+"api/action", map[string]string{"token": host, "type": "start"})
	current.mu.Lock()
	current.game.Result, current.game.Reason = "winner:1", "Golpeó"
	recordCardWin(current.game)
	current.mu.Unlock()

	b, _ := json.Marshal(map[string]string{"token": guest, "type": "rematch"})
	resp, err := http.Post(lanURL+"api/action", "application/json", bytes.NewReader(b))
	if err != nil || resp.StatusCode != 403 {
		t.Fatalf("un invitado no puede iniciar otra ronda (403): %v %v", err, resp)
	}
	post(t, local+"api/action", map[string]string{"token": host, "type": "rematch"})
	current.mu.Lock()
	defer current.mu.Unlock()
	if current.game.Result != "" || current.game.Round != 1 || current.game.Wins[1] != 1 || len(current.game.Cards.Hands[0]) != 8 {
		t.Fatalf("nueva ronda incorrecta: resultado=%q ronda=%d victorias=%v", current.game.Result, current.game.Round, current.game.Wins)
	}
}

func newCheckersGame(board map[int]int) *Game {
	s := &checkersState{Board: make([]int, 64), Turn: 0, ChainFrom: -1}
	for sq, p := range board {
		s.Board[sq] = p
	}
	return &Game{GameType: "checkers", Checkers: s}
}

func hasMove(moves []checkersMove, from, to int) bool {
	for _, m := range moves {
		if m.from == from && m.to == to {
			return true
		}
	}
	return false
}

func TestCheckersFlyingKingCapturesFromADistance(t *testing.T) {
	// Dama blanca en a1 (56); peón negro en d4 (35) con casillas libres entre ambos y detrás.
	g := newCheckersGame(map[int]int{56: 2, 35: -1, 1: -1})
	moves := checkerMoves(g.Checkers, 0, -1)
	for _, to := range []int{28, 21, 14, 7} { // puede caer en cualquier casilla libre detrás
		if !hasMove(moves, 56, to) {
			t.Fatalf("la dama debe poder capturar de largo y caer en %d", to)
		}
	}
	if hasMove(moves, 56, 49) {
		t.Fatal("con una captura disponible no se pueden hacer movimientos simples")
	}
	if err := makeCheckersMove(g, 0, 56, 28); err != nil {
		t.Fatalf("captura de largo rechazada: %v", err)
	}
	if g.Checkers.Board[35] != 0 || g.Checkers.Board[28] != 2 || g.Checkers.Turn != 1 {
		t.Fatalf("estado tras la captura: pieza capturada=%d dama=%d turno=%d",
			g.Checkers.Board[35], g.Checkers.Board[28], g.Checkers.Turn)
	}
}

func TestCheckersKingMovesAnyDistance(t *testing.T) {
	g := newCheckersGame(map[int]int{56: 2, 1: -1})
	moves := checkerMoves(g.Checkers, 0, -1)
	for _, to := range []int{49, 42, 35, 28, 21, 14, 7} {
		if !hasMove(moves, 56, to) {
			t.Fatalf("la dama debe poder moverse hasta %d", to)
		}
	}
}

func TestCheckersMajorityLawAndCapturedStayUntilMoveEnds(t *testing.T) {
	// Peón en a3 (40) puede capturar 1 pieza; peón en e1 (60) puede capturar 2 encadenadas.
	g := newCheckersGame(map[int]int{40: 1, 60: 1, 33: -1, 53: -1, 37: -1})
	moves := checkerMoves(g.Checkers, 0, -1)
	if hasMove(moves, 40, 26) || !hasMove(moves, 60, 46) {
		t.Fatalf("la ley de la mayoría obliga a la captura de 2 piezas: %v", moves)
	}
	if err := makeCheckersMove(g, 0, 40, 26); err == nil {
		t.Fatal("se permitió capturar 1 pieza habiendo una jugada de 2")
	}
	if err := makeCheckersMove(g, 0, 60, 46); err != nil {
		t.Fatal(err)
	}
	s := g.Checkers
	if s.ChainFrom != 46 || s.Turn != 0 || s.Board[53] != -1 {
		t.Fatalf("la cadena debe continuar y la pieza capturada seguir en el tablero: cadena=%d turno=%d pieza=%d",
			s.ChainFrom, s.Turn, s.Board[53])
	}
	if err := makeCheckersMove(g, 0, 46, 28); err != nil {
		t.Fatal(err)
	}
	if s.Board[53] != 0 || s.Board[37] != 0 || s.Board[33] != -1 || s.Turn != 1 || s.ChainFrom != -1 {
		t.Fatalf("al terminar se retiran las capturadas: %v turno=%d", s.Board, s.Turn)
	}
}

func TestCheckersManCannotCaptureBackwards(t *testing.T) {
	// Peón blanco en e5 (28) con un peón negro justo detrás (f4, 37) y casilla libre tras él.
	g := newCheckersGame(map[int]int{28: 1, 37: -1, 1: -1})
	for _, m := range checkerMoves(g.Checkers, 0, -1) {
		if m.captured >= 0 || m.to/8 != 2 {
			t.Fatalf("el peón solo puede avanzar sin capturar hacia atrás: %+v", m)
		}
	}
}

func TestCheckersViewListsLegalMoves(t *testing.T) {
	v := checkersView(newCheckersState())
	legal := v["legal"].([][2]int)
	if len(legal) != 7 { // 7 movimientos de apertura de las blancas
		t.Fatalf("jugadas legales de apertura = %d, esperadas 7", len(legal))
	}
}

func TestGolpeadoTakeDiscardMeld(t *testing.T) {
	c := func(id int, rank, suit string) card { return card{ID: id, Color: suit, Rank: rank} }
	mk := func() (*Game, *cardGameState) {
		s := &cardGameState{Kind: "golpeado", Turn: 0, Direction: 1, UnoOwed: -1,
			Hands: [][]card{
				{c(1, "2", "clubs"), c(2, "A", "clubs"), c(3, "K", "clubs"), c(4, "Q", "clubs"), c(5, "J", "clubs"), c(6, "A", "diamonds")},
				{c(9, "3", "hearts")}},
			Discard: []card{c(8, "10", "clubs")}, Deck: []card{c(10, "4", "hearts")}}
		return &Game{Cards: s}, s
	}
	g, s := mk()
	if err := makeCardAction(g, 0, "take-meld", 0, "", []int{2, 3, 4, 5}, 0, false); err != nil {
		t.Fatalf("10-J-Q-K-A de tréboles debe poder robarse del descarte: %v", err)
	}
	if len(s.Melds) != 1 || len(s.Melds[0].Cards) != 5 || len(s.Discard) != 0 || len(s.Hands[0]) != 2 || !s.Drawn {
		t.Fatalf("estado inesperado: melds=%v descarte=%v mano=%v", s.Melds, s.Discard, s.Hands[0])
	}
	g, _ = mk()
	if err := makeCardAction(g, 0, "take-meld", 0, "", []int{1, 6}, 0, false); err == nil {
		t.Fatal("una combinación inválida debe rechazarse")
	}
}

func TestGolpeadoTakeDiscardWithTwoCards(t *testing.T) {
	c := func(id int, rank, suit string) card { return card{ID: id, Color: suit, Rank: rank} }
	mk := func() *Game {
		return &Game{Cards: &cardGameState{Kind: "golpeado", Turn: 0, Direction: 1, UnoOwed: -1,
			Hands: [][]card{
				{c(1, "2", "clubs"), c(2, "A", "clubs"), c(3, "K", "clubs"), c(4, "Q", "clubs"), c(5, "J", "clubs")},
				{c(9, "3", "hearts")}},
			Discard: []card{c(8, "10", "clubs")}}}
	}
	if err := makeCardAction(mk(), 0, "take-meld", 0, "", []int{4, 5}, 0, false); err != nil {
		t.Fatalf("J+Q con el 10♣ debe poder bajarse: %v", err)
	}
	if err := makeCardAction(mk(), 0, "take-meld", 0, "", []int{3, 4}, 0, false); err == nil {
		t.Fatal("Q+K con el 10♣ no es escalera (falta la J)")
	}
}

func TestOrderMeld(t *testing.T) {
	c := func(id int, rank string) card { return card{ID: id, Color: "clubs", Rank: rank} }
	ranks := func(cs []card) string {
		s := ""
		for _, x := range cs {
			s += x.Rank + " "
		}
		return s
	}
	if got := ranks(orderMeld([]card{c(1, "J"), c(2, "A"), c(3, "10"), c(4, "K"), c(5, "Q")})); got != "10 J Q K A " {
		t.Fatalf("As alto: %q", got)
	}
	if got := ranks(orderMeld([]card{c(1, "3"), c(2, "A"), c(3, "2")})); got != "A 2 3 " {
		t.Fatalf("As bajo: %q", got)
	}
}

func TestTwoPlayerWinsAccumulateAcrossRematches(t *testing.T) {
	g := &Game{Players: [2]*Player{{Name: "A", Wins: 2}, {Name: "B"}}, Result: "0-1"}
	if w := winsView(g); w[0] != 2 || w[1] != 1 {
		t.Fatalf("ajedrez: %v", w)
	}
	g.Result = "winner:0"
	if w := winsView(g); w[0] != 3 || w[1] != 0 {
		t.Fatalf("damas: %v", w)
	}
	g.Result = "1/2-1/2"
	if w := winsView(g); w[0] != 2 || w[1] != 0 {
		t.Fatalf("tablas no suman: %v", w)
	}
}
