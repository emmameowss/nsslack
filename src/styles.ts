/** Everything after the fonts. Cobalt only means "you can press this" or "you're here". */
export const styles = `
:root {
  color-scheme: light dark;
  --page: #ffffff; --text: #1b1b1b; --quiet: #5c5c5c; --line: #dedede; --field: #8b8b8b; --blank: #e9e9e9;
  --accent: #2447c8; --on-accent: #ffffff; --danger: #b3261e; --on-danger: #ffffff;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page: #1c1c1c; --text: #ededed; --quiet: #b0b0b0; --line: #3a3a3a; --field: #7a7a7a; --blank: #343434;
    --accent: #9db0ff; --on-accent: #0c1a52; --danger: #ff9a90; --on-danger: #4a0a05;
  }
}

*, ::before, ::after { box-sizing: border-box; }
body, h1, h2, p, ul, ol, dl, dd, table { margin: 0; padding: 0; }
ul { list-style: none; }
img, svg { display: block; }
[hidden] { display: none !important; }
body {
  min-height: 100vh; display: flex; flex-direction: column; background: var(--page); color: var(--text);
  font: 400 1rem/1.5 'Schibsted Grotesk', system-ui, sans-serif; overflow-wrap: anywhere;
}
h1 { font-size: 1.5rem; line-height: 1.2; font-weight: 600; text-wrap: balance; }
h2 { font-size: 1rem; font-weight: 600; }
b, strong { font-weight: 600; }
a { color: var(--accent); text-underline-offset: .15em; }
a:hover { text-decoration-thickness: 2px; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.quiet { color: var(--quiet); }
.small { font-size: .875rem; }
.nowrap { white-space: nowrap; }
.nowrap, .week, td, .facts dd, .input.code { font-variant-numeric: tabular-nums; }
.step { margin-bottom: .5rem; color: var(--quiet); }
.error { color: var(--danger); font-size: .875rem; }
.stack > * + * { margin-top: 1rem; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.top, main, footer { width: 100%; max-width: 60rem; margin: 0 auto; padding-inline: 1rem; }
main { flex: 1; padding-block: 1rem 3rem; }
main.form { max-width: 32rem; }
main.home { max-width: 40rem; }
main.full, .top:has(+ .full), .full + footer { max-width: none; }
footer { padding-block: 1.5rem; color: var(--quiet); font-size: .875rem; }
footer a { color: inherit; }

.top { display: flex; align-items: center; gap: 1.25rem; min-height: 4rem; white-space: nowrap; }
.brand { margin-right: auto; font-size: 1.125rem; font-weight: 600; }
.brand, .top nav a, .plain { color: inherit; text-decoration: none; }
.top nav { display: flex; gap: 1.25rem; }
.top nav a { padding-block: .5rem; }
.top nav a:hover, .plain:hover { text-decoration: underline; }
.top nav [aria-current] { color: var(--accent); font-weight: 600; }

.menu { position: relative; }
.menu summary { display: flex; align-items: center; gap: .5rem; padding-block: .375rem; cursor: pointer; font-weight: 600; list-style: none; }
.menu summary::-webkit-details-marker { display: none; }
.menu summary > span { max-width: 10rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.menu .pop {
  position: absolute; right: 0; top: 100%; z-index: 3; min-width: 11rem; padding-block: .375rem;
  background: var(--page); border: 1px solid var(--field); border-radius: 6px;
}
.menu .pop a, .menu .pop button {
  display: block; width: 100%; padding: .5rem 1rem; border: 0; background: none; color: inherit; font: inherit; text-align: left; text-decoration: none; cursor: pointer;
}
.menu .pop a:hover, .menu .pop button:hover { color: var(--accent); text-decoration: underline; }

.face { flex: none; display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: 6px; object-fit: cover; background: var(--blank); font-weight: 600; }
.face.big { width: 4rem; height: 4rem; font-size: 1.5rem; }

.btn {
  display: inline-block; padding: .5625rem 1.125rem; border: 1px solid var(--accent); border-radius: 6px;
  background: var(--accent); color: var(--on-accent); font: inherit; font-weight: 600; text-decoration: none; text-align: center; white-space: nowrap; cursor: pointer;
}
.btn:hover { background: color-mix(in srgb, var(--accent) 85%, var(--text)); }
.btn.second { background: none; color: var(--accent); }
.btn.second:hover { border-color: var(--text); color: var(--text); }
.btn.delete { background: var(--danger); border-color: var(--danger); color: var(--on-danger); }
label { font-weight: 600; }
.input {
  display: block; width: 100%; min-width: 0; padding: .5rem .75rem; border: 1px solid var(--field); border-radius: 6px;
  background: var(--page); color: var(--text); font: inherit;
}
.input::placeholder { color: var(--quiet); opacity: 1; }
.input[aria-invalid] { border-color: var(--danger); }
.input.code { font-size: 1.5rem; }
input[type=checkbox] { flex: none; width: 1.125rem; height: 1.125rem; margin: 0; accent-color: var(--accent); }
summary.danger { width: fit-content; color: var(--danger); font-weight: 600; cursor: pointer; }
summary.danger + * { margin-top: .75rem; }
.choice { display: grid; grid-template-columns: auto 1fr; gap: 0 .75rem; align-items: center; }
.choice p { grid-column: 2; }
.note { margin-bottom: 1.5rem; padding: .75rem 0; border-block: 1px solid var(--line); }
.botcode { font-size: clamp(1.25rem, 7vw, 2.125rem); font-weight: 600; white-space: nowrap; user-select: all; }
ol { padding-left: 1.5rem; }
li::marker { font-variant-numeric: normal; }
ol li + li { margin-top: .25rem; }

/* A big square with smaller ones around it. Each count has its own shape, so there are no gaps. */
.tiles { display: grid; gap: 4px; grid-auto-flow: dense; width: 100%; }
.tiles > * { width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; object-fit: cover; }
.tiles > span { padding: .5rem; background: var(--blank); font-size: .75rem; line-height: 1.2; font-weight: 600; }
.tiles > span:first-child { font-size: 1.25rem; }
.n1 { max-width: 300px; aspect-ratio: 1; }
.n2 { grid-template: 1fr / repeat(2, 1fr); aspect-ratio: 2; }
.n3 { max-width: 450px; grid-template: repeat(2, 1fr) / repeat(3, 1fr); aspect-ratio: 3 / 2; }
.n4 { max-width: 400px; grid-template: repeat(3, 1fr) / repeat(4, 1fr); aspect-ratio: 4 / 3; }
.n5 { grid-template: repeat(2, 1fr) / repeat(4, 1fr); aspect-ratio: 2; }
.n6 { max-width: 450px; grid-template: repeat(3, 1fr) / repeat(3, 1fr); aspect-ratio: 1; }
.n7 { grid-template: repeat(3, 1fr) / repeat(6, 1fr); aspect-ratio: 2; }
.n3 > :first-child, .n5 > :first-child, .n6 > :first-child, .n7 > :nth-child(2) { grid-area: span 2 / span 2; }
.n4 > :first-child, .n7 > :first-child { grid-area: span 3 / span 3; }
/* Home: current game on the left, second beside it, the rest around that. Cropped to fit the window. */
.full .tiles {
  max-width: none; aspect-ratio: 4 / 3; min-height: 15rem; max-height: calc(100vh - 16rem);
  grid-template: repeat(3, minmax(0, 1fr)) / repeat(6, minmax(0, 1fr));
}
.full .n1 > :first-child { grid-area: 1 / 1 / -1 / -1; }
.full .n2 > *, .full .n3 > :first-child, .full .n5 > :first-child, .full .n7 > :first-child { grid-area: span 3 / span 3; }
.full .n3 > :nth-child(2), .full .n5 > :nth-child(2) { grid-area: span 2 / span 3; }
.full .n3 > :nth-child(3) { grid-area: span 1 / span 3; }
.full .n5 > :nth-child(n + 3) { grid-area: auto; }
/* An even number of small ones needs its own columns to keep them all the same size. */
.full .n4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.full .n6 { grid-template-columns: repeat(8, minmax(0, 1fr)); }
.full .n4 > :first-child { grid-area: span 3 / span 2; }
.full .n4 > :nth-child(2) { grid-area: span 2 / span 2; }
.full .n6 > :first-child { grid-area: span 3 / span 4; }
.full .n6 > :nth-child(2) { grid-area: span 2 / span 4; }
.full .n7 > :nth-child(2) { grid-area: span 2 / span 2; }
.full .n7 > :nth-child(3) { grid-area: 3 / 4; }
.full .n7 > :nth-child(4) { grid-area: 1 / 6; }
.full .n7 > :nth-child(5) { grid-area: 2 / 6; }
.tile { position: relative; background: var(--blank); }
.tile img { position: absolute; width: 100%; height: 100%; object-fit: cover; }
.tiles .label { display: block; position: absolute; inset: auto 0 0; padding: .375rem; background: none; font-size: .75rem; line-height: 1.25; }
.tiles .label * { display: block; padding: 0; background: none; font-size: inherit; line-height: inherit; }
.tiles .label span { font-weight: 400; }
.tiles .tile:nth-child(n + 3) .label span { font-weight: 600; }
.tiles .tile:first-child .label h1 { font-size: 1rem; }
.tiles .tile:nth-child(n + 3) .label b { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
/* White text has to stay readable on any art. */
.has-art .label { padding-top: 2rem; background: linear-gradient(transparent, rgb(0 0 0 / .62) 2rem, rgb(0 0 0 / .8)); color: #fff; }
@media (min-width: 36rem) {
  .full .tiles { aspect-ratio: 2; }
  .tiles .label { padding: 1rem; font-size: 1rem; }
  .tiles .tile:first-child .label h1, .tiles .tile:first-child .label b { font-size: 1.5rem; }
}
@media (min-width: 64rem) {
  .tiles .tile:first-child .label { padding: 1.5rem; }
  .tiles .tile:first-child .label h1, .tiles .tile:first-child .label b { font-size: 2.125rem; line-height: 1.15; }
  .tiles .tile:nth-child(2) .label b { font-size: 1.5rem; }
}
@media (min-width: 36rem) { .tiles .has-art .label { padding-top: 3rem; background: linear-gradient(transparent, rgb(0 0 0 / .62) 3rem, rgb(0 0 0 / .8)); } }
.c1 { background: #5bb5a2 !important; } .c2 { background: #e5a23d !important; } .c3 { background: #6f86d6 !important; }
.c4 { background: #d9776c !important; } .c5 { background: #9a72bd !important; }

.now { margin-top: 1.25rem; }
.now h1 + p { margin-top: .25rem; }
.now .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: 1rem; }
.emoji { display: inline; width: 1.3em; height: 1.3em; object-fit: contain; vertical-align: -.25em; }

.hero { display: grid; gap: 2rem; align-items: center; padding-block: 1rem; }
.hero h1 { font-size: 2.125rem; line-height: 1.1; letter-spacing: -.01em; }

.rows { border-bottom: 1px solid var(--line); }
.row { display: flex; align-items: center; gap: .75rem; padding-block: .5rem; border-top: 1px solid var(--line); }
.row > .what { flex: 1; min-width: 0; }
.art { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; object-fit: cover; background: var(--blank); color: var(--quiet); }
.head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem 1.5rem; margin-bottom: 1rem; }
.person { display: flex; align-items: center; gap: 1rem; margin-bottom: 1.25rem; }
.person > div { min-width: 0; }
.part { margin-top: 2rem; }
.part > h2 { margin-bottom: .5rem; }
.part > .small { margin-top: .5rem; }
.pair { display: grid; gap: 0 2rem; }
.people { display: grid; border-bottom: 1px solid var(--line); }

.week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: .375rem; }
.week li { display: flex; flex-direction: column; }
.week svg { width: 100%; height: auto; margin-bottom: .5rem; }
.week .bar { fill: var(--blank); stroke: var(--field); }
.week .base { fill: var(--field); }
.weeks { display: flex; gap: 1.25rem; }
table { width: 100%; border-collapse: collapse; font-size: .875rem; }
th, td { padding: .5rem 0; border-top: 1px solid var(--line); text-align: left; font-weight: 400; vertical-align: top; }
thead th { border-top: 0; color: var(--quiet); }
th + td, td + td, th + th { padding-left: 1rem; text-align: right; white-space: nowrap; }
.facts { display: grid; grid-template-columns: 1fr auto; font-size: .875rem; }
.facts > * { padding-block: .5rem; border-top: 1px solid var(--line); }
.facts dt { color: var(--quiet); }

.find { display: flex; gap: .5rem; flex: 0 1 22rem; }
.game { display: grid; grid-template-columns: 2.25rem minmax(0, 1fr) 5rem; gap: .5rem .75rem; align-items: center; padding-block: .5rem; border-top: 1px solid var(--line); }
.game > label { font-weight: 400; }
.game .set { grid-column: 2 / -1; }
.game .hide { display: flex; align-items: center; justify-content: flex-end; gap: .5rem; font-weight: 400; grid-column: -2 / -1; grid-row: 1; white-space: nowrap; }
.game:has(:checked) > .art { opacity: .4; }
.game:has(:checked) > label:first-of-type { color: var(--quiet); }
.more { margin-top: 1rem; }
.savebar { position: sticky; bottom: 0; z-index: 2; display: flex; align-items: center; justify-content: flex-end; gap: 1rem; margin-top: 1rem; padding-block: .75rem; background: var(--page); border-top: 1px solid var(--field); }

@media (max-width: 35.99rem) {
  .tiles > span:not(:first-child) { padding: .25rem; font-size: .6875rem; }
  .top { gap: .625rem; }
  .top nav { gap: .625rem; font-size: .9375rem; }
  .menu summary > span, .menu summary > svg { display: none; }
  .week { font-size: .8125rem; }
}
@media (min-width: 36rem) {
  .pair { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .game { grid-template-columns: 2.25rem minmax(0, 1fr) 14rem 5rem; }
  .game .set { grid-column: 3; grid-row: 1; }
}
@media (min-width: 52rem) {
  main { padding-block: 1.5rem 4rem; }
  .hero { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 3rem; padding-block: 3rem; }
  .people { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 2.5rem; }
  .split { display: grid; grid-template-columns: minmax(0, 1fr) 20rem; gap: 0 3rem; align-items: start; }
  .week { gap: 1rem; }
}
@media (prefers-reduced-motion: no-preference) {
  .changed .tiles > :first-child { animation: grow .35s ease-out; transform-origin: top right; position: relative; z-index: 1; }
  .menu[open] .pop { animation: open .1s ease-out; }
  @keyframes grow { from { transform: scale(.34); } }
  @keyframes open { from { opacity: 0; } }
}
`;
