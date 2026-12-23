# Variant study (C8)

Which treatments each of the 62 curated variants needs. Written from `client/src/study/variants.ts`.

| Variant | Recipe | In plain words | Treatments |
| --- | --- | --- | --- |
| No Variant | `r-y-g-b-p` | The standard game: five suits, each built from 1 up to 5. | None |
| Black (6 Suits) | `r-y-g-b-p-bk` | A sixth suit, black, with only one copy of every card. Lose one and that suit can’t be finished. | Extra suit, Copies tag |
| Rainbow | `r-y-g-b-ra` | Every color clue touches the fifth suit. | Extra suit, Clue frame, Clue buttons |
| Pink | `r-y-g-b-pi` | Every number clue touches the fifth suit. | Extra suit, Number bubble |
| White | `r-y-g-b-wh` | No color clue touches the fifth suit. | Extra suit, Clue frame, Clue buttons |
| Brown | `r-y-g-b-br` | No number clue touches the fifth suit. | Extra suit, Number bubble |
| Omni | `r-y-g-b-om` | Every clue touches the fifth suit, color or number. | Extra suit, Clue frame, Number bubble, Clue buttons |
| Null | `r-y-g-b-nu` | No clue ever touches the fifth suit. | Extra suit, Clue frame, Number bubble, Clue buttons |
| Muddy Rainbow | `r-y-g-b-brra` | Every color clue touches the fifth suit, but no number clue does. | Extra suit, Clue frame, Number bubble, Clue buttons |
| Light Pink | `r-y-g-b-whpi` | Every number clue touches the fifth suit, but no color clue does. | Extra suit, Clue frame, Number bubble, Clue buttons |
| Prism | `r-y-g-b-pr` | The fifth suit’s cards are each touched by one color, set by their number: 1 red, 2 yellow, 3 green, 4 blue, 5 red. | Extra suit, Clue frame, Clue buttons |
| Orange | `r-y-g-b-or` | The fifth suit is orange, and it works backwards: choosing Play discards an orange card, and choosing Discard plays it. | Extra suit, Swap mark |
| Dark Rainbow (6 Suits) | `r-y-g-b-p-ra.dark` | Every color clue touches the sixth suit. It has only one copy of each card. | Extra suit, Clue frame, Copies tag, Clue buttons |
| Dark Pink (6 Suits) | `r-y-g-b-p-pi.dark` | Every number clue touches the sixth suit. It has only one copy of each card. | Extra suit, Number bubble, Copies tag |
| Gray (6 Suits) | `r-y-g-b-p-wh.dark` | No color clue touches the sixth suit. It has only one copy of each card. | Extra suit, Clue frame, Copies tag, Clue buttons |
| Dark Brown (6 Suits) | `r-y-g-b-p-br.dark` | No number clue touches the sixth suit. It has only one copy of each card. | Extra suit, Number bubble, Copies tag |
| Dark Omni (6 Suits) | `r-y-g-b-p-om.dark` | Every clue touches the sixth suit, color or number. It has only one copy of each card. | Extra suit, Clue frame, Number bubble, Copies tag, Clue buttons |
| Dark Null (6 Suits) | `r-y-g-b-p-nu.dark` | No clue ever touches the sixth suit. It has only one copy of each card. | Extra suit, Clue frame, Number bubble, Copies tag, Clue buttons |
| Cocoa Rainbow (6 Suits) | `r-y-g-b-p-brra.dark` | Every color clue touches the sixth suit, but no number clue does. It has only one copy of each card. | Extra suit, Clue frame, Number bubble, Copies tag, Clue buttons |
| Gray Pink (6 Suits) | `r-y-g-b-p-whpi.dark` | Every number clue touches the sixth suit, but no color clue does. It has only one copy of each card. | Extra suit, Clue frame, Number bubble, Copies tag, Clue buttons |
| Dark Prism (6 Suits) | `r-y-g-b-p-pr.dark` | A sixth suit whose cards are each touched by one color, set by their number: 1 red, 2 yellow, 3 green, 4 blue, 5 purple. Only one copy of each card. | Extra suit, Clue frame, Copies tag, Clue buttons |
| Dark Orange (6 Suits) | `r-y-g-b-p-or.dark` | A sixth suit, orange, that works backwards: choosing Play discards the card, and choosing Discard plays it. Only one copy of each card. | Extra suit, Copies tag, Swap mark |
| Rainbow-Ones | `r-y-g-b-p_1ra` | Every color clue touches the 1s. | Clue frame |
| Pink-Ones | `r-y-g-b-p_1pi` | Every number clue touches the 1s. You can’t say “1” in a clue. | Number bubble, Clue buttons |
| White-Ones | `r-y-g-b-p_1wh` | No color clue touches the 1s. | Clue frame |
| Brown-Ones | `r-y-g-b-p_1br` | No number clue touches the 1s. You can’t say “1” in a clue. | Number bubble, Clue buttons |
| Omni-Ones | `r-y-g-b-p_1om` | Every clue touches the 1s, color or number. You can’t say “1” in a clue. | Clue frame, Number bubble, Clue buttons |
| Null-Ones | `r-y-g-b-p_1nu` | No clue ever touches the 1s. You can’t say “1” in a clue. | Clue frame, Number bubble, Clue buttons |
| Muddy-Rainbow-Ones | `r-y-g-b-p_1brra` | Every color clue touches the 1s, but no number clue does. You can’t say “1” in a clue. | Clue frame, Number bubble, Clue buttons |
| Light-Pink-Ones | `r-y-g-b-p_1whpi` | Every number clue touches the 1s, but no color clue does. You can’t say “1” in a clue. | Clue frame, Number bubble, Clue buttons |
| Deceptive-Ones | `r-y-g-b-p_1de` | Each 1 is touched by the wrong number clue, a set one for its suit. You can’t say “1” in a clue. | Number bubble, Clue buttons |
| Orange-Ones | `r-y-g-b-p_1or` | All 1s work backwards: choosing Play discards one, and choosing Discard plays it. | Swap mark |
| Rainbow-Fives | `r-y-g-b-p_5ra` | Every color clue touches the 5s. | Clue frame |
| Pink-Fives | `r-y-g-b-p_5pi` | Every number clue touches the 5s. You can’t say “5” in a clue. | Number bubble, Clue buttons |
| White-Fives | `r-y-g-b-p_5wh` | No color clue touches the 5s. | Clue frame |
| Brown-Fives | `r-y-g-b-p_5br` | No number clue touches the 5s. You can’t say “5” in a clue. | Number bubble, Clue buttons |
| Omni-Fives | `r-y-g-b-p_5om` | Every clue touches the 5s, color or number. You can’t say “5” in a clue. | Clue frame, Number bubble, Clue buttons |
| Null-Fives | `r-y-g-b-p_5nu` | No clue ever touches the 5s. You can’t say “5” in a clue. | Clue frame, Number bubble, Clue buttons |
| Muddy-Rainbow-Fives | `r-y-g-b-p_5brra` | Every color clue touches the 5s, but no number clue does. You can’t say “5” in a clue. | Clue frame, Number bubble, Clue buttons |
| Light-Pink-Fives | `r-y-g-b-p_5whpi` | Every number clue touches the 5s, but no color clue does. You can’t say “5” in a clue. | Clue frame, Number bubble, Clue buttons |
| Deceptive-Fives | `r-y-g-b-p_5de` | Each 5 is touched by the wrong number clue, a set one for its suit. You can’t say “5” in a clue. | Number bubble, Clue buttons |
| Orange-Fives | `r-y-g-b-p_5or` | All 5s work backwards: choosing Play discards one, and choosing Discard plays it. | Swap mark |
| Purple Reversed | `r-y-g-b-p.rev` | Purple is built downwards, from 5 to 1. It has three 5s and only one 1. | Copies tag, Stack sign |
| Critical Twos (6 Suits) | `r-y-g-b-p-t_2crit` | Six suits, and only one copy of every 2. | Extra suit, Copies tag |
| Critical Threes (6 Suits) | `r-y-g-b-p-t_3crit` | Six suits, and only one copy of every 3. | Extra suit, Copies tag |
| Critical Fours (6 Suits) | `r-y-g-b-p-t_4crit` | Six suits, and only one copy of every 4. | Extra suit, Copies tag |
| Scarce Ones (6 Suits) | `r-y-g-b-p-t_1scarce` | Six suits, and two copies of every 1 instead of three. | Extra suit, Copies tag |
| Cow and Pig | `r-y-g-b-p_cowpig` | You see which cards a clue touches, but hear only “Moo” for a color or “Oink” for a number. | Animal sounds |
| Duck | `r-y-g-b-p_duck` | You see which cards a clue touches, but hear only “Quack”: not even whether it was a color or a number. | Animal sounds |
| Color Blind | `r-y-g-b-p_cb` | Color clues don’t point at any cards. You learn only that you hold at least one card of that color. | Unlit clue |
| Number Blind | `r-y-g-b-p_nb` | Number clues don’t point at any cards. You learn only that you hold at least one card of that number. | Unlit clue |
| Totally Blind | `r-y-g-b-p_cb_nb` | No clue points at any cards. You learn only that something in your hand matches it. | Unlit clue |
| Odds and Evens | `r-y-g-b-p_oe` | The only number clues are “odd” (1, 3 and 5) and “even” (2 and 4). | Clue buttons |
| Up or Down (6 Suits) | `r-y-g-b-p-t_updown` | Six suits, each built up from 1 or down from 5, as you choose. A Start card can begin a suit in place of its 1 or 5, and there is only one of every 1, 5 and Start. | Extra suit, Number bubble, Copies tag, Stack sign, Start card |
| Throw It in a Hole (6 Suits) | `r-y-g-b-p-t_hole` | Six suits, and played cards vanish face down. Nobody is told whether a play worked, or how many mistakes there are. | Extra suit, The hole |
| Sudoku | `r-y-g-b-p_sudoku` | Each suit starts at a different number and wraps round from 5 back to 1. There are two copies of every card. | Copies tag, Stack sign |
| Ambiguous (6 Suits) | `tomato-mahogany-emerald-olive-berry-navy` | Six suits but only three color clues. Red, green and blue clues each touch two suits. | Extra suit, Clue frame, Shared colors, Clue buttons |
| Very Ambiguous (6 Suits) | `tomato-mahogany-carrot-berry-navy-sky` | Six suits but only two color clues. Red and blue clues each touch three suits. | Extra suit, Clue frame, Shared colors, Clue buttons |
| Extremely Ambiguous (6 Suits) | `berry-navy-sky-iceea-aquaea-oceanea` | Six suits and a single color clue, blue, that touches every card. | Extra suit, Clue frame, Shared colors, Clue buttons |
| Dual-Color | `peach-cardinal-lime-cyan-indigo` | Every suit is made of two colors, and a clue of either color touches it. | Clue frame, Shared colors, Clue buttons |
| Dual-Color (6 Suits) | `peach-gold-magenta-lime-jade-cyan` | Six suits, each made of two of the colors red, yellow, green and blue. A clue of either color touches it. | Extra suit, Clue frame, Shared colors, Clue buttons |
| Ambiguous & Dual-Color Mix | `peach-tangerine-magenta-violet-lime-jungle` | Six suits in three pairs. Both suits of a pair are made of the same two colors, so color clues can’t tell them apart. | Extra suit, Clue frame, Shared colors, Clue buttons |
