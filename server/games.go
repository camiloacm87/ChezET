package server

import (
	"errors"
	"fmt"
	mrand "math/rand"
	"sort"
	"strings"
	"time"
)

// ---------------------------------------------------------------------------
// Damas españolas
//   - Tablero 8x8; blancas (jugador 0) abajo y empiezan.
//   - El peón mueve y captura solo hacia adelante.
//   - La dama (reina) es voladora: mueve cualquier distancia en diagonal y captura
//     una pieza a distancia, cayendo en cualquier casilla libre detrás de ella.
//   - Capturar es obligatorio y hay que elegir la jugada que captura MÁS piezas
//     (ley de la mayoría; si hay empate, se elige libremente).
//   - Las piezas capturadas se retiran al terminar la jugada: hasta entonces siguen
//     en el tablero, bloquean el paso y no se pueden capturar dos veces.
//   - Un peón que llega a la última fila se corona y su turno termina.
//   - Tablas: 20 jugadas por bando solo con damas, sin capturas ni movimientos de peón.
// ---------------------------------------------------------------------------

type checkersState struct {
	Board     []int `json:"board"`
	Turn      int   `json:"turn"`
	ChainFrom int   `json:"chainFrom"`
	// ChainCaptured son las piezas capturadas en la jugada en curso (siguen en el
	// tablero hasta que ésta termina).
	ChainCaptured []int `json:"chainCaptured"`
	// NoProgress cuenta las jugadas seguidas de dama sin captura ni avance de peón.
	NoProgress  int `json:"noProgress"`
	lastCapture bool
}

// checkersDrawPlies: tablas tras 20 jugadas por bando (40 en total) solo con damas,
// sin captura ni movimiento de peón.
const checkersDrawPlies = 40

type checkersMove struct {
	from     int
	to       int
	captured int
}

func newCheckersState() *checkersState {
	s := &checkersState{Board: make([]int, 64), ChainFrom: -1}
	for row := 0; row < 3; row++ {
		for col := 0; col < 8; col++ {
			if (row+col)%2 == 1 {
				s.Board[row*8+col] = -1
			}
		}
	}
	for row := 5; row < 8; row++ {
		for col := 0; col < 8; col++ {
			if (row+col)%2 == 1 {
				s.Board[row*8+col] = 1
			}
		}
	}
	return s
}

// checkersView es lo que ven los jugadores: el estado más las jugadas legales del
// turno actual (para resaltarlas en el tablero).
func checkersView(s *checkersState) map[string]any {
	legal := [][2]int{}
	for _, m := range checkerMoves(s, s.Turn, s.ChainFrom) {
		legal = append(legal, [2]int{m.from, m.to})
	}
	captured := s.ChainCaptured
	if captured == nil {
		captured = []int{}
	}
	return map[string]any{
		"board": s.Board, "turn": s.Turn, "chainFrom": s.ChainFrom,
		"chainCaptured": captured, "noProgress": s.NoProgress, "legal": legal,
	}
}

var checkerDirs = [4][2]int{{-1, -1}, {-1, 1}, {1, -1}, {1, 1}} // {fila, columna}

func inBoard(r, c int) bool { return r >= 0 && r < 8 && c >= 0 && c < 8 }

func isOwnPiece(p, player int) bool   { return (player == 0 && p > 0) || (player == 1 && p < 0) }
func isEnemyPiece(p, player int) bool { return (player == 0 && p < 0) || (player == 1 && p > 0) }
func crownRow(player, sq int) bool    { return (player == 0 && sq/8 == 0) || (player == 1 && sq/8 == 7) }

func forwardRow(player int) int {
	if player == 0 {
		return -1
	}
	return 1
}

// captureSteps lista las capturas de un solo salto de la pieza en from. Las piezas
// marcadas en dead ya fueron capturadas en esta jugada: bloquean y no se recapturan.
func captureSteps(b *[64]int, dead *[64]bool, player, from int) []checkersMove {
	piece := b[from]
	king := abs(piece) == 2
	var out []checkersMove
	r, c := from/8, from%8
	for _, d := range checkerDirs {
		if !king && d[0] != forwardRow(player) {
			continue // el peón solo captura hacia adelante
		}
		rr, cc := r+d[0], c+d[1]
		if king {
			for inBoard(rr, cc) && b[rr*8+cc] == 0 {
				rr, cc = rr+d[0], cc+d[1]
			}
		}
		if !inBoard(rr, cc) {
			continue
		}
		enemy := rr*8 + cc
		if !isEnemyPiece(b[enemy], player) || dead[enemy] {
			continue
		}
		lr, lc := rr+d[0], cc+d[1]
		for inBoard(lr, lc) && b[lr*8+lc] == 0 {
			out = append(out, checkersMove{from: from, to: lr*8 + lc, captured: enemy})
			if !king {
				break
			}
			lr, lc = lr+d[0], lc+d[1]
		}
	}
	return out
}

// chainDepth devuelve cuántas capturas más puede encadenar la pieza en pos.
func chainDepth(b *[64]int, dead *[64]bool, player, pos int) int {
	best := 0
	for _, m := range captureSteps(b, dead, player, pos) {
		piece := b[pos]
		n := 1
		if !(abs(piece) == 1 && crownRow(player, m.to)) { // al coronar termina la jugada
			b[pos], b[m.to], dead[m.captured] = 0, piece, true
			n += chainDepth(b, dead, player, m.to)
			dead[m.captured], b[m.to], b[pos] = false, 0, piece
		}
		if n > best {
			best = n
		}
	}
	return best
}

// plainMoves lista los movimientos sin captura.
func plainMoves(b *[64]int, player int) []checkersMove {
	var out []checkersMove
	for from, piece := range b {
		if !isOwnPiece(piece, player) {
			continue
		}
		king := abs(piece) == 2
		r, c := from/8, from%8
		for _, d := range checkerDirs {
			if !king && d[0] != forwardRow(player) {
				continue
			}
			rr, cc := r+d[0], c+d[1]
			for inBoard(rr, cc) && b[rr*8+cc] == 0 {
				out = append(out, checkersMove{from: from, to: rr*8 + cc, captured: -1})
				if !king {
					break
				}
				rr, cc = rr+d[0], cc+d[1]
			}
		}
	}
	return out
}

// checkerMoves devuelve las jugadas (saltos) legales del jugador. Si hay capturas
// posibles solo se permiten las que llevan a capturar el máximo de piezas. Con
// fromOnly >= 0 se continúa una captura múltiple con esa pieza.
func checkerMoves(s *checkersState, player, fromOnly int) []checkersMove {
	var b [64]int
	copy(b[:], s.Board)
	var dead [64]bool
	for _, i := range s.ChainCaptured {
		dead[i] = true
	}
	type scored struct {
		m checkersMove
		n int
	}
	var caps []scored
	best := 0
	for from := range b {
		if !isOwnPiece(b[from], player) || (fromOnly >= 0 && from != fromOnly) {
			continue
		}
		for _, m := range captureSteps(&b, &dead, player, from) {
			n := 1
			if piece := b[from]; !(abs(piece) == 1 && crownRow(player, m.to)) {
				b[from], b[m.to], dead[m.captured] = 0, piece, true
				n += chainDepth(&b, &dead, player, m.to)
				dead[m.captured], b[m.to], b[from] = false, 0, piece
			}
			caps = append(caps, scored{m, n})
			if n > best {
				best = n
			}
		}
	}
	if best > 0 {
		out := make([]checkersMove, 0, len(caps))
		for _, c := range caps {
			if c.n == best {
				out = append(out, c.m)
			}
		}
		return out
	}
	if fromOnly >= 0 {
		return nil
	}
	return plainMoves(&b, player)
}

func makeCheckersMove(g *Game, player, from, to int) error {
	s := g.Checkers
	if s == nil || player != s.Turn {
		return errors.New("no es tu turno")
	}
	if from < 0 || from >= 64 || to < 0 || to >= 64 {
		return errors.New("movimiento inválido")
	}
	found := checkersMove{from: -1, captured: -1}
	for _, m := range checkerMoves(s, player, s.ChainFrom) {
		if m.from == from && m.to == to {
			found = m
			break
		}
	}
	if found.from != from {
		return errors.New("movimiento ilegal; capturar es obligatorio y debes capturar el mayor número de piezas posible")
	}
	piece := s.Board[from]
	wasMan := abs(piece) == 1
	s.Board[from], s.Board[to] = 0, piece
	s.lastCapture = found.captured >= 0
	if found.captured >= 0 {
		s.NoProgress = 0
		s.ChainCaptured = append(s.ChainCaptured, found.captured)
		// ¿Debe seguir capturando? (al coronar termina el turno)
		if !(wasMan && crownRow(player, to)) {
			var b [64]int
			copy(b[:], s.Board)
			var dead [64]bool
			for _, i := range s.ChainCaptured {
				dead[i] = true
			}
			if len(captureSteps(&b, &dead, player, to)) > 0 {
				s.ChainFrom = to
				return nil
			}
		}
	} else if wasMan {
		s.NoProgress = 0
	} else {
		s.NoProgress++
	}
	// Fin de la jugada: se retiran las piezas capturadas y se corona.
	for _, i := range s.ChainCaptured {
		s.Board[i] = 0
	}
	s.ChainCaptured, s.ChainFrom = nil, -1
	if wasMan && crownRow(player, to) {
		if piece > 0 {
			s.Board[to] = 2
		} else {
			s.Board[to] = -2
		}
	}
	s.Turn = 1 - player
	hasPiece := false
	for _, p := range s.Board {
		if isOwnPiece(p, s.Turn) {
			hasPiece = true
			break
		}
	}
	if !hasPiece || len(checkerMoves(s, s.Turn, -1)) == 0 {
		g.Result = fmt.Sprintf("winner:%d", player)
		g.Reason = "Victoria en Damas"
	} else if s.NoProgress >= checkersDrawPlies {
		g.Result = "1/2-1/2"
		g.Reason = "Tablas: 20 jugadas por bando solo con damas, sin capturas"
	}
	return nil
}

// checkerSquare da el nombre de una casilla de Damas (a1 abajo a la izquierda).
func checkerSquare(i int) string { return fmt.Sprintf("%c%d", 'a'+i%8, 8-i/8) }

// recordCheckersMove anota la jugada en g.Moves. Una captura múltiple del mismo
// jugador se agrega a la misma anotación (c3xe5xg7).
func recordCheckersMove(g *Game, from, to int, capture, continuesChain bool) {
	sep := "-"
	if capture {
		sep = "x"
	}
	if continuesChain && len(g.Moves) > 0 {
		g.Moves[len(g.Moves)-1] += sep + checkerSquare(to)
		return
	}
	g.Moves = append(g.Moves, checkerSquare(from)+sep+checkerSquare(to))
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

type card struct {
	ID    int    `json:"id"`
	Color string `json:"color"`
	Rank  string `json:"rank"`
}

type meld struct {
	Owner int    `json:"owner"`
	Cards []card `json:"cards"`
}

type cardGameState struct {
	Kind       string
	Hands      [][]card
	Deck       []card
	Discard    []card
	Melds      []meld
	Turn       int
	Direction  int
	Drawn      bool
	Opening    bool
	TurnCount  int
	HitAllowed bool
	UnoOwed    int
	Scores     []int
	LastDrawn  int // UNO: carta robada en este turno (la única que se puede jugar tras robar)
}

// deckEmpty indica que ya no hay cartas que robar (ni descarte que barajar).
func deckEmpty(s *cardGameState) bool { return len(s.Deck) == 0 && len(s.Discard) <= 1 }

func cardDeck(uno bool) []card {
	out := []card{}
	id := 0
	colors := []string{"red", "yellow", "green", "blue"}
	for _, color := range colors {
		out = append(out, card{ID: id, Color: color, Rank: "0"})
		id++
		for _, rank := range []string{"1", "2", "3", "4", "5", "6", "7", "8", "9", "skip", "reverse", "draw2"} {
			for copy := 0; copy < 2; copy++ {
				out = append(out, card{ID: id, Color: color, Rank: rank})
				id++
			}
		}
	}
	if uno {
		for _, rank := range []string{"wild", "wild4"} {
			for copy := 0; copy < 4; copy++ {
				out = append(out, card{ID: id, Rank: rank})
				id++
			}
		}
	}
	mrand.New(mrand.NewSource(time.Now().UnixNano())).Shuffle(len(out), func(i, j int) {
		out[i], out[j] = out[j], out[i]
	})
	return out
}

func newUnoState(players int) *cardGameState {
	s := &cardGameState{Kind: "uno", Hands: make([][]card, players), Direction: 1, UnoOwed: -1}
	s.Deck = cardDeck(true)
	for n := 0; n < 7; n++ {
		for p := 0; p < players; p++ {
			s.Hands[p] = append(s.Hands[p], s.takeDeckCard())
		}
	}
	for {
		top := s.takeDeckCard()
		if top.Rank == "skip" || top.Rank == "reverse" || top.Rank == "draw2" || top.Rank == "wild" || top.Rank == "wild4" {
			s.Deck = append(s.Deck, top) // al final, para no volver a sacarla
			continue
		}
		s.Discard = append(s.Discard, top)
		break
	}
	return s
}

func newGolpeadoState(players int) *cardGameState {
	s := &cardGameState{Kind: "golpeado", Hands: make([][]card, players), Direction: 1,
		Opening: true, HitAllowed: false, Scores: make([]int, players), UnoOwed: -1}
	decks := 1
	if players == 8 {
		decks = 2
	}
	s.Deck = golpeadoDeck(decks)
	for p := 0; p < players; p++ {
		count := 7
		if p == 0 {
			count = 8
		}
		for n := 0; n < count; n++ {
			s.Hands[p] = append(s.Hands[p], s.takeDeckCard())
		}
	}
	return s
}

func golpeadoDeck(decks int) []card {
	out := []card{}
	id := 0
	for deck := 0; deck < decks; deck++ {
		for _, suit := range []string{"hearts", "diamonds", "clubs", "spades"} {
			for _, rank := range []string{"A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"} {
				out = append(out, card{ID: id, Color: suit, Rank: rank})
				id++
			}
		}
	}
	mrand.New(mrand.NewSource(time.Now().UnixNano())).Shuffle(len(out), func(i, j int) {
		out[i], out[j] = out[j], out[i]
	})
	return out
}

func (s *cardGameState) takeDeckCard() card {
	if len(s.Deck) == 0 && len(s.Discard) > 1 {
		top := s.Discard[len(s.Discard)-1]
		s.Deck = append([]card(nil), s.Discard[:len(s.Discard)-1]...)
		s.Discard = []card{top}
		mrand.New(mrand.NewSource(time.Now().UnixNano())).Shuffle(len(s.Deck), func(i, j int) {
			s.Deck[i], s.Deck[j] = s.Deck[j], s.Deck[i]
		})
	}
	if len(s.Deck) == 0 {
		return card{ID: -1}
	}
	c := s.Deck[0]
	s.Deck = s.Deck[1:]
	return c
}

func cardGameView(s *cardGameState, player int) map[string]any {
	counts := make([]int, len(s.Hands))
	for i := range s.Hands {
		counts[i] = len(s.Hands[i])
	}
	view := map[string]any{
		"kind": s.Kind, "turn": s.Turn, "direction": s.Direction, "counts": counts,
		"discard": s.Discard, "drawn": s.Drawn, "opening": s.Opening,
		"turnCount": s.TurnCount, "hitAllowed": s.HitAllowed, "melds": s.Melds,
		"scores": s.Scores, "unoOwed": s.UnoOwed, "deckEmpty": deckEmpty(s), "lastDrawn": s.LastDrawn, "deckCount": len(s.Deck),
	}
	if player >= 0 && player < len(s.Hands) {
		view["hand"] = s.Hands[player]
	} else {
		view["hand"] = []card{}
	}
	return view
}

func makeCardAction(g *Game, player int, action string, cardID int, color string, ids []int, meldIndex int, callUno bool) error {
	s := g.Cards
	if s != nil && s.Kind == "uno" && action == "catch" {
		return catchUno(s, player) // cualquiera puede pillar, no solo quien tiene el turno
	}
	if s == nil || player != s.Turn {
		return errors.New("no es tu turno")
	}
	if s.Kind == "uno" {
		return makeUnoAction(g, s, player, action, cardID, color, callUno)
	}
	return makeGolpeadoAction(g, s, player, action, cardID, ids, meldIndex)
}

func makeUnoAction(g *Game, s *cardGameState, player int, action string, cardID int, color string, callUno bool) error {
	hand := s.Hands[player]
	switch action {
	case "draw":
		if s.Drawn {
			return errors.New("ya robaste en este turno")
		}
		c := s.takeDeckCard()
		if c.ID < 0 {
			return errors.New("no quedan cartas para robar: pasa el turno")
		}
		if s.UnoOwed >= 0 && player != s.UnoOwed {
			s.UnoOwed = -1
		}
		s.Hands[player] = append(hand, c)
		s.Drawn = true
		s.LastDrawn = c.ID
		if !unoPlayable(c, s.Discard[len(s.Discard)-1]) {
			advanceCardTurn(s)
		}
	case "pass":
		if !s.Drawn && !deckEmpty(s) {
			return errors.New("solo puedes pasar después de robar")
		}
		if s.UnoOwed >= 0 && player != s.UnoOwed {
			s.UnoOwed = -1
		}
		advanceCardTurn(s)
		if s.UnoOwed >= 0 && s.Turn == s.UnoOwed {
			s.UnoOwed = -1
		}
	case "play":
		idx := findCard(hand, cardID)
		if idx < 0 {
			return errors.New("esa carta no está en tu mano")
		}
		if s.Drawn && cardID != s.LastDrawn {
			return errors.New("tras robar solo puedes jugar la carta robada o pasar")
		}
		c := hand[idx]
		top := s.Discard[len(s.Discard)-1]
		if !unoPlayable(c, top) {
			return errors.New("esa carta no se puede jugar ahora")
		}
		if c.Rank == "wild" || c.Rank == "wild4" {
			if color != "red" && color != "yellow" && color != "green" && color != "blue" {
				return errors.New("elige un color")
			}
			if c.Rank == "wild4" {
				for i, held := range hand {
					if i != idx && held.Color == top.Color {
						return errors.New("no puedes usar +4 si tienes una carta del color actual")
					}
				}
			}
			c.Color = color
		}
		if s.UnoOwed >= 0 && player != s.UnoOwed {
			s.UnoOwed = -1
		}
		s.Hands[player] = removeCard(hand, idx)
		s.Discard = append(s.Discard, c)
		if len(s.Hands[player]) == 0 {
			g.Result = fmt.Sprintf("winner:%d", player)
			g.Reason = "Ganó UNO"
			return nil
		}
		if len(s.Hands[player]) == 1 && !callUno {
			s.UnoOwed = player
		}
		switch c.Rank {
		case "reverse":
			s.Direction *= -1
			advanceCardTurn(s)
			if len(s.Hands) == 2 {
				advanceCardTurn(s)
			}
		case "skip":
			advanceCardTurn(s)
			advanceCardTurn(s)
		case "draw2":
			next := nextCardPlayer(s, player)
			drawCards(s, next, 2)
			advanceCardTurn(s)
			advanceCardTurn(s)
		case "wild4":
			next := nextCardPlayer(s, player)
			drawCards(s, next, 4)
			advanceCardTurn(s)
			advanceCardTurn(s)
		default:
			advanceCardTurn(s)
		}
		if s.UnoOwed >= 0 && s.Turn == s.UnoOwed {
			s.UnoOwed = -1
		}
	default:
		return errors.New("acción de UNO desconocida")
	}
	return nil
}

// catchUno castiga con 2 cartas a quien no dijo UNO. Puede hacerlo cualquier otro jugador.
func catchUno(s *cardGameState, player int) error {
	if player < 0 || player >= len(s.Hands) || s.UnoOwed < 0 || s.UnoOwed == player {
		return errors.New("nadie a quien pillar")
	}
	drawCards(s, s.UnoOwed, 2)
	s.UnoOwed = -1
	return nil
}

func unoPlayable(c, top card) bool {
	return c.Rank == "wild" || c.Rank == "wild4" || c.Color == top.Color || c.Rank == top.Rank
}

func makeGolpeadoAction(g *Game, s *cardGameState, player int, action string, cardID int, ids []int, meldIndex int) error {
	switch action {
	case "draw":
		if s.Drawn || (s.Opening && player == 0) {
			return errors.New("no puedes robar ahora")
		}
		c := s.takeDeckCard()
		if c.ID < 0 {
			return errors.New("no quedan cartas para robar")
		}
		s.Hands[player] = append(s.Hands[player], c)
		s.Drawn = true
	case "take-meld", "take-attach":
		// Robar la carta de arriba del descarte: solo vale si se usa de inmediato
		// en una combinación nueva o enchufada a una ya bajada.
		if s.Drawn || (s.Opening && player == 0) {
			return errors.New("no puedes robar ahora")
		}
		if len(s.Discard) == 0 {
			return errors.New("el descarte está vacío")
		}
		top := s.Discard[len(s.Discard)-1]
		cards, rest, ok := selectCards(s.Hands[player], ids)
		if !ok || len(cards) == 0 {
			return errors.New("selecciona las cartas de tu mano que irán con la del descarte")
		}
		if len(rest) == 0 {
			return errors.New("deja al menos una carta para descartar")
		}
		cards = append(cards, top)
		if action == "take-meld" {
			if !validMeld(cards) {
				return errors.New("con la carta del descarte no formas una tercia o escalera válida")
			}
			s.Melds = append(s.Melds, meld{Owner: player, Cards: orderMeld(cards)})
		} else {
			if meldIndex < 0 || meldIndex >= len(s.Melds) {
				return errors.New("selecciona una combinación para enchufar")
			}
			combined := append(append([]card(nil), s.Melds[meldIndex].Cards...), cards...)
			if !validMeld(combined) {
				return errors.New("esas cartas no completan la combinación")
			}
			s.Melds[meldIndex].Cards = orderMeld(combined)
		}
		s.Discard = s.Discard[:len(s.Discard)-1]
		s.Hands[player] = rest
		s.Drawn = true
	case "discard":
		if s.Opening && player == 0 {
			idx := findCard(s.Hands[player], cardID)
			if idx < 0 {
				return errors.New("esa carta no está en tu mano")
			}
			s.Discard = append(s.Discard, s.Hands[player][idx])
			s.Hands[player] = removeCard(s.Hands[player], idx)
			s.Opening = false
			advanceGolpeadoTurn(s)
			return nil
		}
		if !s.Drawn && !deckEmpty(s) {
			return errors.New("roba una carta antes de descartar")
		}
		idx := findCard(s.Hands[player], cardID)
		if idx < 0 {
			return errors.New("esa carta no está en tu mano")
		}
		s.Discard = append(s.Discard, s.Hands[player][idx])
		s.Hands[player] = removeCard(s.Hands[player], idx)
		advanceGolpeadoTurn(s)
	case "meld":
		if (!s.Drawn && !deckEmpty(s)) || len(ids) < 3 {
			return errors.New("roba primero y selecciona al menos tres cartas")
		}
		cards, rest, ok := selectCards(s.Hands[player], ids)
		if !ok || !validMeld(cards) {
			return errors.New("selecciona una tercia o una escalera válida")
		}
		if len(rest) == 0 {
			return errors.New("deja al menos una carta para descartar")
		}
		s.Hands[player] = rest
		s.Melds = append(s.Melds, meld{Owner: player, Cards: orderMeld(cards)})
	case "attach":
		if (!s.Drawn && !deckEmpty(s)) || meldIndex < 0 || meldIndex >= len(s.Melds) || len(ids) == 0 {
			return errors.New("selecciona una combinación y cartas para enchufar")
		}
		cards, rest, ok := selectCards(s.Hands[player], ids)
		if !ok {
			return errors.New("una carta seleccionada no está en tu mano")
		}
		combined := append(append([]card(nil), s.Melds[meldIndex].Cards...), cards...)
		if !validMeld(combined) {
			return errors.New("esas cartas no completan la combinación")
		}
		if len(rest) == 0 {
			return errors.New("deja al menos una carta para descartar")
		}
		s.Hands[player] = rest
		s.Melds[meldIndex].Cards = orderMeld(combined)
	case "hit":
		if !s.HitAllowed || s.Drawn {
			return errors.New("solo puedes golpear al inicio de tu turno después de la primera vuelta")
		}
		scores := make([]int, len(s.Hands))
		for i := range s.Hands {
			for _, c := range s.Hands[i] {
				scores[i] += golpeadoPoints(c)
			}
		}
		minOther := -1
		for i, score := range scores {
			if i != player && (minOther < 0 || score < minOther) {
				minOther = score
			}
		}
		if scores[player] >= minOther {
			scores[player] *= 2
		}
		winner := 0
		tie := false
		for i := 1; i < len(scores); i++ {
			if scores[i] < scores[winner] {
				winner, tie = i, false
			} else if scores[i] == scores[winner] {
				tie = true
			}
		}
		g.Cards.Scores = scores
		if tie {
			g.Result = "1/2-1/2"
		} else {
			g.Result = fmt.Sprintf("winner:%d", winner)
		}
		g.Reason = "Golpeó: puntajes " + formatScores(scores)
	default:
		return errors.New("acción de Golpeado desconocida")
	}
	return nil
}

// autoCardTurn juega por el jugador al que se le agotó el tiempo: en UNO roba
// una carta (si aún no robó) y pasa; en Golpeado roba si hace falta y descarta
// la última carta de su mano.
func autoCardTurn(g *Game) {
	s := g.Cards
	p := s.Turn
	if s.Kind == "uno" {
		if !s.Drawn {
			drawCards(s, p, 1)
		}
		if s.UnoOwed >= 0 && p != s.UnoOwed {
			s.UnoOwed = -1
		}
		advanceCardTurn(s)
		if s.UnoOwed >= 0 && s.Turn == s.UnoOwed {
			s.UnoOwed = -1
		}
		return
	}
	if !(s.Opening && p == 0) && !s.Drawn {
		drawCards(s, p, 1)
	}
	if n := len(s.Hands[p]); n > 0 {
		s.Discard = append(s.Discard, s.Hands[p][n-1])
		s.Hands[p] = s.Hands[p][:n-1]
	}
	s.Opening = false
	advanceCardTurn(s)
}

func advanceCardTurn(s *cardGameState) {
	s.Turn = nextCardPlayer(s, s.Turn)
	s.Drawn = false
	s.TurnCount++
	if s.Kind == "golpeado" && s.TurnCount >= len(s.Hands) {
		s.HitAllowed = true
	}
}

func advanceGolpeadoTurn(s *cardGameState) { advanceCardTurn(s) }

func nextCardPlayer(s *cardGameState, from int) int {
	return (from + s.Direction + len(s.Hands)) % len(s.Hands)
}

func drawCards(s *cardGameState, player, count int) {
	for i := 0; i < count; i++ {
		c := s.takeDeckCard()
		if c.ID >= 0 {
			s.Hands[player] = append(s.Hands[player], c)
		}
	}
}

func findCard(hand []card, id int) int {
	for i, c := range hand {
		if c.ID == id {
			return i
		}
	}
	return -1
}

func removeCard(hand []card, idx int) []card {
	return append(hand[:idx], hand[idx+1:]...)
}

func selectCards(hand []card, ids []int) ([]card, []card, bool) {
	seen := map[int]bool{}
	selected := []card{}
	rest := append([]card(nil), hand...)
	for _, id := range ids {
		if seen[id] {
			return nil, nil, false
		}
		seen[id] = true
		idx := findCard(rest, id)
		if idx < 0 {
			return nil, nil, false
		}
		selected = append(selected, rest[idx])
		rest = removeCard(rest, idx)
	}
	return selected, rest, true
}

func validMeld(cards []card) bool {
	if len(cards) < 3 {
		return false
	}
	group := true
	for _, c := range cards[1:] {
		if c.Rank != cards[0].Rank {
			group = false
			break
		}
	}
	if group {
		return true
	}
	for _, c := range cards {
		if c.Color != cards[0].Color {
			return false
		}
	}
	ranks := make([]int, len(cards))
	hasAce := false
	for i, c := range cards {
		n, ok := golpeadoRank(c.Rank)
		if !ok {
			return false
		}
		ranks[i] = n
		hasAce = hasAce || n == 1
	}
	if consecutive(ranks) {
		return true // As bajo: A-2-3…
	}
	if hasAce { // As alto: …Q-K-A
		for i, n := range ranks {
			if n == 1 {
				ranks[i] = 14
			}
		}
		return consecutive(ranks)
	}
	return false
}

// orderMeld ordena una escalera de menor a mayor (el As va al inicio o al final
// según cómo cierre la escalera); las tercias quedan como están.
func orderMeld(cards []card) []card {
	out := append([]card(nil), cards...)
	val := func(c card, aceHigh bool) int {
		n, _ := golpeadoRank(c.Rank)
		if n == 1 && aceHigh {
			return 14
		}
		return n
	}
	for _, c := range out[1:] {
		if c.Rank == out[0].Rank {
			return out // tercia: todas del mismo valor
		}
	}
	aceHigh := false
	for _, c := range out {
		if c.Rank == "K" {
			aceHigh = true // …Q-K-A: el As va al final
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return val(out[i], aceHigh) < val(out[j], aceHigh) })
	return out
}

func consecutive(ranks []int) bool {
	sorted := append([]int(nil), ranks...)
	sort.Ints(sorted)
	for i := 1; i < len(sorted); i++ {
		if sorted[i] != sorted[i-1]+1 {
			return false
		}
	}
	return true
}

// removeCardPlayer saca a un jugador de UNO/Golpeado en plena partida: sus cartas
// vuelven al fondo del mazo y el turno pasa a quien corresponda.
func removeCardPlayer(g *Game, idx int) {
	if idx < 0 || idx >= len(g.ExtraPlayers) {
		return
	}
	g.ExtraPlayers = append(g.ExtraPlayers[:idx], g.ExtraPlayers[idx+1:]...)
	if idx < len(g.Wins) {
		g.Wins = append(g.Wins[:idx], g.Wins[idx+1:]...)
	}
	s := g.Cards
	if s == nil || idx >= len(s.Hands) {
		return
	}
	s.Deck = append(s.Deck, s.Hands[idx]...)
	s.Hands = append(s.Hands[:idx], s.Hands[idx+1:]...)
	if idx < len(s.Scores) {
		s.Scores = append(s.Scores[:idx], s.Scores[idx+1:]...)
	}
	for i := range s.Melds {
		switch {
		case s.Melds[i].Owner == idx:
			s.Melds[i].Owner = -1 // combinación de quien salió
		case s.Melds[i].Owner > idx:
			s.Melds[i].Owner--
		}
	}
	switch {
	case s.UnoOwed == idx:
		s.UnoOwed = -1
	case s.UnoOwed > idx:
		s.UnoOwed--
	}
	n := len(s.Hands)
	if n == 0 {
		return
	}
	switch {
	case s.Turn == idx: // el turno pasa al siguiente en el sentido de juego
		s.Drawn = false
		if s.Direction < 0 {
			s.Turn = (idx - 1 + n) % n
		} else {
			s.Turn = idx % n
		}
	case idx < s.Turn:
		s.Turn--
	}
}

func golpeadoRank(rank string) (int, bool) {
	switch rank {
	case "A":
		return 1, true
	case "J":
		return 11, true
	case "Q":
		return 12, true
	case "K":
		return 13, true
	}
	var n int
	_, err := fmt.Sscanf(rank, "%d", &n)
	return n, err == nil && n >= 2 && n <= 10
}

func golpeadoPoints(c card) int {
	if c.Rank == "A" {
		return 1
	}
	if c.Rank == "J" || c.Rank == "Q" || c.Rank == "K" {
		return 10
	}
	var n int
	_, _ = fmt.Sscanf(c.Rank, "%d", &n)
	return n
}

func formatScores(scores []int) string {
	parts := make([]string, len(scores))
	for i, score := range scores {
		parts[i] = fmt.Sprintf("J%d: %d", i+1, score)
	}
	return strings.Join(parts, " · ")
}
