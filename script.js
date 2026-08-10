const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const scoreValue    = document.getElementById("scoreValue");
const oversValue    = document.getElementById("oversValue");
const ballsValue    = document.getElementById("ballsValue");
const lastBallValue = document.getElementById("lastBallValue");
const batsmenValue  = document.getElementById("batsmenValue");
const bowlerValue   = document.getElementById("bowlerValue");
const overlay       = document.getElementById("overlay");
const legBtn        = document.getElementById("legBtn");
const offBtn        = document.getElementById("offBtn");
const pauseBtn      = document.getElementById("pauseBtn");
const practiceModeBtn = document.getElementById("practiceModeBtn");
const scoreLabelEl    = document.getElementById("scoreLabelEl");
const targetLabelEl   = document.getElementById("targetLabelEl");

const W = canvas.width;
const H = canvas.height;

// The sides you can pick from, strongest first. `code` is the HUD label,
// `color` is the shirt the canvas paints and `accent` is the sleeve trim.
const TEAMS = [
  { code: "IND", name: "India",         color: "#2f6fd0", accent: "#f5a623" },
  { code: "AUS", name: "Australia",     color: "#f2c200", accent: "#146b3a" },
  { code: "ENG", name: "England",       color: "#16305c", accent: "#d92b2b" },
  { code: "PAK", name: "Pakistan",      color: "#1e6b35", accent: "#f0f0f0" },
  { code: "NZ", name: "New Zealand",   color: "#1c1c1c", accent: "#d6d6d6" },
  { code: "SA", name: "South Africa",  color: "#0f9d58", accent: "#f2c200" },
  { code: "SL", name: "Sri Lanka",     color: "#214e8a", accent: "#f2b705" },
  { code: "BAN", name: "Bangladesh",    color: "#00694a", accent: "#d62828" },
  { code: "WI", name: "West Indies",   color: "#7a1f2b", accent: "#f2c200" },
  { code: "AFG", name: "Afghanistan",   color: "#5aa9e6", accent: "#d92b2b" },
  { code: "ZIM", name: "Zimbabwe",      color: "#c8102e", accent: "#1d8a4e" },
  { code: "IRE", name: "Ireland",       color: "#2ecc71", accent: "#16305c" },
];


// Indices into TEAMS. cycleTeam() is the only thing that writes these, and it
// never lets them land on the same side.
const MATCH = { battingIdx: 0, bowlingIdx: 3 };   // India vs Pakistan

const battingTeam = () => TEAMS[MATCH.battingIdx];
const bowlingTeam = () => TEAMS[MATCH.bowlingIdx];

// Step one picker by `dir`, hopping over whichever side the other picker holds.
function cycleTeam(which, dir) {
  const key   = which === "batting" ? "battingIdx" : "bowlingIdx";
  const taken = which === "batting" ? MATCH.bowlingIdx : MATCH.battingIdx;
  let i = MATCH[key];
  do { i = (i + dir + TEAMS.length) % TEAMS.length; } while (i === taken);
  MATCH[key] = i;
  renderTeamPickers();
  updateHud();
}

// Paint the current selection into the intro panel. No-ops when that panel
// isn't on screen (the overlay is shared with the team list and scorecard).
function renderTeamPickers() {
  for (const [which, team] of [["batting", battingTeam()], ["bowling", bowlingTeam()]]) {
    const nameEl = document.getElementById(`${which}TeamName`);
    if (nameEl) nameEl.textContent = team.name;
  }
}

const GAME = {
  maxBalls: 30,
  maxWickets: 3,
  state: "menu",
  score: 0,
  balls: 0,
  wickets: 0,
  lastBallText: "Waiting…",
  currentOverBalls: [],
  otherTeamScore: 0,
  otherTeamWickets: 0,
  message: "",
  messageColor: "#ffffff",
  messageTimer: 0,
  impacts: [],
  confetti: [],
  trails: [],
  fieldMarkers: [],
  pitchMarks: [],
  shotTimingScore: null,
  shotTimingOffsetNorm: 0,   // -1 early, 0 perfect, +1 late
  practiceMode: false,
  paused: false,
  finishResult: null,
  strikerIdx: 0,
  nonStrikerIdx: 1,
  nextBatsmanIdx: 2,
  batterRuns:  [0, 0, 0, 0, 0],
  batterBalls: [0, 0, 0, 0, 0],
  batterFours: [0, 0, 0, 0, 0],
  batterSixes: [0, 0, 0, 0, 0],
  battedOut:   [false, false, false, false, false],
  dismissals:  [null, null, null, null, null],
};

// The pitch lies on the outfield, entirely below the boundary rope at y=308 —
// its far end must never ride up into the stands.
const pitch = {
  topY: 356,
  bottomY: 712,
  centerX: W / 2,
  widthTop: 74,
  widthBottom: 372,
  bowlerY: 350,
};

// Where things sit along the pitch. 0 = release, 1 = the keeper's gloves.
const BAT_PROGRESS   = 0.86;    // the striker's feet
const STUMP_PROGRESS = 0.925;   // the striker's stumps

// Camera. The screen position of a point uses a real 1/z perspective divide
// rather than a straight lerp, so the far half of the pitch compresses towards
// the bowler and the near half spreads out. That shallow angle is what makes
// vertical movement — the bounce — actually readable.
const CAM_NEAR = 2.0;   // camera-to-keeper distance, in pitch lengths
const CAM_SPAN = 2.0;   // how long the pitch is in those same units

function depthT(progress) {
  const zNear = CAM_NEAR, zFar = CAM_NEAR + CAM_SPAN;
  const z = CAM_NEAR + (1 - progress) * CAM_SPAN;
  return (1 / z - 1 / zFar) / (1 / zNear - 1 / zFar);
}

const striker = {
  x: pitch.centerX,
  swingSide: null,
  swingTimer: 0,
  poseTime: 0,
};

const wicketAnim = {
  active: false,
  timer: 0,
  pieces: [],
};

// ── The field ────────────────────────────────────────────────────────────────
// Nine fielders in polar coordinates around the striker: `angle` in degrees
// where 0 is straight down the ground and negative is leg side (screen left),
// `dist` as a fraction of the way to the boundary. Catches are not a dice roll
// — a shot flies to a real spot and is caught only if somebody is standing
// there, so how far you hit it is what decides your fate.
const FIELDERS = [
  { name: "mid-on",   angle: -26, dist: 0.46 },   // in close, leg side
  { name: "long-on",  angle: -30, dist: 0.90 },   // deep, screen left
  { name: "long-off", angle:  30, dist: 0.90 },   // deep, screen right
];

// Only three of them, so each covers a decent arc — otherwise nothing would
// ever carry to hand. Catches stay uncommon because the gaps are enormous.
const CATCH_ANGLE = 10;     // degrees either side a fielder can reach
const CATCH_DIST  = 0.07;   // and how far up/down the ground

// How far and how square a shot flies, keyed off the tier it earned. Time it
// and it carries over everyone; mistime it and it loops up square, dropping
// short — which is exactly where the ring is standing. There are deliberate
// gaps between fielders, so landing in the ring is a risk, not a sentence.
const SHOT_CARRY  = { 6: [1.08, 1.32], 4: [0.98, 1.14], 2: [0.58, 0.86], 1: [0.30, 0.54] };
const SHOT_SPREAD = { 6: [4, 32],      4: [6, 42],      2: [8, 56],      1: [14, 66] };

function shotLanding(side, runs) {
  const sign = side === "leg" ? -1 : 1;
  const [d0, d1] = SHOT_CARRY[runs]  ?? SHOT_CARRY[1];
  const [a0, a1] = SHOT_SPREAD[runs] ?? SHOT_SPREAD[1];
  return { angle: sign * rand(a0, a1), dist: rand(d0, d1) };
}

function fielderAt(landing) {
  return FIELDERS.find(f =>
    Math.abs(f.angle - landing.angle) <= CATCH_ANGLE &&
    Math.abs(f.dist  - landing.dist)  <= CATCH_DIST) || null;
}

// Project a polar field position to the screen. The batsman is the origin and
// the outfield fans out and up towards the boundary rope.
function fieldPos(angle, dist) {
  const base = project(BAT_PROGRESS);
  const rad = (angle * Math.PI) / 180;
  const reach = 640;
  const depth = Math.cos(rad) * dist;
  const across = Math.sin(rad) * dist;
  return {
    x: pitch.centerX + across * reach,
    y: base.groundY - depth * 300 - dist * 40,
    // 1.9 lifts the small fielder sketch up to the same build as the bowler,
    // then distance shrinks the deep men.
    scale: clamp(1.15 - dist * 0.63, 0.4, 1.15) * 1.9,
  };
}

let ball = null;
let spawnCooldown = 0.7;
let lastTime = performance.now();
let flashLeg = 0;
let flashOff = 0;

// Every delivery in the bowler's book. Reading the fields:
//   idealTime     when to swing, in seconds after release — also sets the
//                 flight length, so a bigger number literally arrives slower
//   scoringWindow timing tolerance; the SIX window is 0.15 × this (see TIERS)
//   swingCurve    lateral movement, negative = towards leg, positive = off
//   length        where it pitches, 0 = bowler's end, 1 = the stumps
//   bounceLift    how much it climbs off the pitch
//   color1/2      ball colour — the only pre-bounce tell once practice mode
//                 is off, so it marks the FAMILY, not the individual ball
const DELIVERY_TYPES = [
  // ── Seam & swing ── bowled in the pace overs
  {
    name: "Inswinger",
    bowler: "pace",
    preferredSide: "leg",
    idealTime: 0.5,
    scoringWindow: 0.48,
    swingCurve: -130,
    airShare: 0.9,
    bounceLift: 30,
    length: 0.64,
    color1: "#ef5350", color2: "#8d1010",
    desc: "hooping into the pads",
  },
  {
    name: "Outswinger",
    bowler: "pace",
    preferredSide: "off",
    idealTime: 0.51,
    scoringWindow: 0.48,
    swingCurve: 130,
    airShare: 0.9,
    bounceLift: 30,
    length: 0.64,
    color1: "#ef5350", color2: "#8d1010",
    desc: "swinging hard across you",
  },
  {
    name: "Yorker",
    bowler: "pace",
    preferredSide: "leg",
    idealTime: 0.43,
    scoringWindow: 0.35,
    swingCurve: 20,
    airShare: 0.65,
    bounceLift: 6,
    length: 0.8,
    color1: "#ff7b54", color2: "#92211d",
    desc: "arrowing in at the toes",
  },
  {
    name: "Bouncer",
    bowler: "pace",
    preferredSide: "off",
    idealTime: 0.56,
    scoringWindow: 0.48,
    swingCurve: 60,
    airShare: 0.5,
    bounceLift: 61,
    length: 0.44,
    color1: "#ff5c5c", color2: "#7a0d0d",
    desc: "rearing at your throat",
  },
  {
    name: "Reverse Swing",
    bowler: "pace",
    preferredSide: "leg",
    idealTime: 0.48,
    scoringWindow: 0.38,
    swingCurve: -160,
    airShare: 0.92,
    bounceLift: 16,
    length: 0.74,
    color1: "#b4463c", color2: "#5a0f0f",
    desc: "hooping in late and fast",
  },
  {
    name: "Off Cutter",
    bowler: "pace",
    preferredSide: "leg",
    idealTime: 0.55,
    scoringWindow: 0.44,
    swingCurve: -85,
    airShare: 0.14,
    bounceLift: 42,
    length: 0.62,
    color1: "#d9584f", color2: "#6e1414",
    desc: "cutting back off the seam",
  },
  {
    name: "Leg Cutter",
    bowler: "pace",
    preferredSide: "off",
    idealTime: 0.56,
    scoringWindow: 0.44,
    swingCurve: 85,
    airShare: 0.14,
    bounceLift: 42,
    length: 0.62,
    color1: "#d9584f", color2: "#6e1414",
    desc: "spitting away off the seam",
  },
  {
    name: "Slower Ball",
    bowler: "pace",
    preferredSide: "off",
    idealTime: 0.66,
    scoringWindow: 0.46,
    swingCurve: 50,
    airShare: 0.72,
    bounceLift: 39,
    length: 0.56,
    color1: "#ef5350", color2: "#8d1010",
    desc: "dipping out of the hand",
  },

  {
    // Never pitches, so there is no kick and no bounce to read - just a
    // beachball at waist height. Huge scoring window makes it the easiest ball
    // in the game, and `weight` keeps it to roughly one every twenty balls.
    name: "Full Toss",
    bowler: "pace",
    weight: 0.45,
    preferredSide: "leg",
    idealTime: 0.56,
    scoringWindow: 0.7,
    swingCurve: 30,
    bounceLift: 0,
    length: 1,
    color1: "#ff9e9e", color2: "#c2413f",
    desc: "no bounce - free hit",
  },

  // ── Spin ── bowled in the spin overs
  {
    name: "Off Break",
    bowler: "spin",
    preferredSide: "leg",
    idealTime: 0.76,
    scoringWindow: 0.52,
    swingCurve: -165,
    airShare: 0.18,
    bounceLift: 20,
    length: 0.66,
    color1: "#b5603c", color2: "#5c2410",
    desc: "ripping back square",
  },
  {
    name: "Leg Break",
    bowler: "spin",
    preferredSide: "off",
    idealTime: 0.78,
    scoringWindow: 0.52,
    swingCurve: 175,
    airShare: 0.18,
    bounceLift: 20,
    length: 0.65,
    color1: "#c06a42", color2: "#63290f",
    desc: "spitting away past the edge",
  },
  {
    name: "Googly",
    bowler: "spin",
    preferredSide: "leg",
    idealTime: 0.8,
    scoringWindow: 0.5,
    swingCurve: -155,
    airShare: 0.2,
    bounceLift: 19,
    length: 0.68,
    color1: "#a85838", color2: "#55210e",
    desc: "the wrong'un, turning back in",
  },
  {
    name: "Doosra",
    bowler: "spin",
    preferredSide: "off",
    idealTime: 0.79,
    scoringWindow: 0.5,
    swingCurve: 155,
    airShare: 0.2,
    bounceLift: 19,
    length: 0.67,
    color1: "#bd6f4a", color2: "#612a12",
    desc: "spinning the other way",
  },
  {
    name: "Top Spinner",
    bowler: "spin",
    preferredSide: "leg",
    idealTime: 0.74,
    scoringWindow: 0.54,
    swingCurve: 24,
    airShare: 0.35,
    bounceLift: 35,
    length: 0.7,
    color1: "#c9784e", color2: "#6b2f14",
    desc: "no turn, but it climbs",
  },
  {
    name: "Arm Ball",
    bowler: "spin",
    preferredSide: "off",
    idealTime: 0.75,
    scoringWindow: 0.5,
    swingCurve: 28,
    airShare: 0.6,
    bounceLift: 14,
    length: 0.72,
    color1: "#ad5c3a", color2: "#58230f",
    desc: "skidding straight on",
  },
  {
    name: "Carrom Ball",
    bowler: "spin",
    preferredSide: "off",
    idealTime: 0.82,
    scoringWindow: 0.48,
    swingCurve: 165,
    airShare: 0.16,
    bounceLift: 19,
    length: 0.64,
    color1: "#b26449", color2: "#5a2612",
    desc: "flicked out of the fingers",
  },
];



// ── Scoring tiers ────────────────────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH for shot outcomes. `minScore` is the lowest timing
// score (0–100) that still pays `runs`; tiers are ordered best-first and the
// last one must be minScore 0 so every score matches something.
//
// The run cascade in judgeShot(), the timing-meter band sizes, the band
// colours and the marker colour are ALL derived from this table. Tighten a
// window by raising a minScore and the meter redraws to match automatically —
// there is nothing else to keep in sync.
//
// Real-time width of a tier = (100 − minScore)/100 × scoringWindow × 2,
// so it scales per delivery: the yorker's 0.35s window is tighter than the
// 0.48s of the others at every tier.
// `label` is the compact tag on the timing meter, `banner` the big flash across
// the middle of the screen. A dot gets no banner at all — you don't celebrate
// missing it — which is why banner is null rather than empty.
const TIERS = [
  { runs: 6, minScore: 93, label: "6",   banner: "SIX!",   text: "Perfectly timed", color: "#ffe58a", band: "rgba(255,229,138,0.78)" },
  { runs: 4, minScore: 82, label: "4",   banner: "FOUR!",  text: "Timed sweetly",   color: "#97f4b8", band: "rgba(151,244,184,0.50)" },
  { runs: 2, minScore: 62, label: "2",   banner: "DOUBLE", text: "Decent timing",   color: "#ffb450", band: "rgba(255,180,80,0.45)" },
  { runs: 1, minScore: 30, label: "1",   banner: "SINGLE", text: "Mistimed single", color: "#ff8a5c", band: "rgba(255,138,92,0.42)" },
  { runs: 0, minScore: 0,  label: "DOT", banner: null,     text: "Poor timing",     color: "#ff6464", band: "rgba(255,100,100,0.55)" },
];

// Banner for a run value, derived from TIERS so there is no second copy of
// "6 means SIX!" anywhere in the file.
const RUN_BANNER = Object.fromEntries(TIERS.map(t => [t.runs, t.banner]));

// Playing down the wrong line is the one outcome timing does not decide, so it
// gets its own wording — declared once, used by the banner, the log and the
// meter. The banner only fires in practice mode: outside it, working out that
// you read the ball wrong is the game.
const WRONG_SIDE = {
  banner:    "WRONG SIDE",
  text:      "Wrong side · nicked for 1",     // practice mode: say it plainly
  blindText: "Nicked for a single",           // outside it: no free hint
  missText:  "Wrong side",   // when the timing was too poor to even nick it
  color:     "#9fb0c0",      // marker greys out; your timing wasn't the problem
};

// |offsetNorm| edges for each tier. Since score = (1 − |offsetNorm|) × 100,
// a tier's outer edge sits at (100 − minScore) / 100.
const TIER_EDGES = TIERS.map((tier, i) => ({
  tier,
  normLo: i === 0 ? 0 : (100 - TIERS[i - 1].minScore) / 100,
  normHi: (100 - tier.minScore) / 100,
}));

// The meter mirrors those edges around a single central top-tier band:
// worst-early at the top, down through PERFECT, out to worst-late.
const METER_BANDS = [
  ...TIER_EDGES.slice(1).reverse().map(e => ({ tier: e.tier, from: -e.normHi, to: -e.normLo })),
  { tier: TIER_EDGES[0].tier, from: -TIER_EDGES[0].normHi, to: TIER_EDGES[0].normHi },
  ...TIER_EDGES.slice(1).map(e => ({ tier: e.tier, from: e.normLo, to: e.normHi })),
];

function tierForScore(score) {
  return TIERS.find(t => score >= t.minScore);
}

function tierForNorm(norm) {
  return tierForScore(Math.round((1 - clamp(Math.abs(norm), 0, 1)) * 100));
}

// ── The bowling attack ───────────────────────────────────────────────────────
// One bowler per over, and a bowler only bowls what they can bowl: the pace
// men get the seam and swing, the spinners get the turn. Which deliveries are
// available is derived from the `bowler` tag on each type, so adding a new
// delivery automatically lands in the right attack.
const BOWLERS = [
  { name: "Akram",   type: "pace" },
  { name: "Warne",   type: "spin" },
  { name: "Ambrose", type: "pace" },
  { name: "Murali",  type: "spin" },
  { name: "Steyn",   type: "pace" },
];

const BOWLER_LABEL = { pace: "pace", spin: "spin" };

function currentBowler() {
  const over = Math.floor(GAME.balls / 6);
  return BOWLERS[over % BOWLERS.length];
}

function repertoire(bowlerType) {
  return DELIVERY_TYPES.filter(d => d.bowler === bowlerType);
}

function rand(min, max) { return Math.random() * (max - min) + min; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOutSine(t) { return -(Math.cos(Math.PI * t) - 1) / 2; }

// Project a point on (or above) the pitch to the screen.
//   progress  0 = bowler's end, 1 = keeper's end
//   lateral   -100..100 across the pitch
//   height    in stump-heights; 1.0 is the top of the stumps
// `y` is where the ball is drawn, `groundY` is the turf directly beneath it —
// the gap between those two is the whole illusion.
const HEIGHT_PX = 68;   // screen pixels per stump-height at the striker's end

function project(progress, lateral = 0, height = 0) {
  const t = depthT(progress);
  const groundY = lerp(pitch.topY, pitch.bottomY, t);
  const halfWidth = lerp(pitch.widthTop, pitch.widthBottom, t) / 2;
  const scale = lerp(0.40, 1.28, t);
  return {
    x: pitch.centerX + (lateral / 100) * halfWidth,
    y: groundY - height * HEIGHT_PX * scale,
    groundY,
    halfWidth,
    scale,
  };
}

// People get a gentler scale than strict perspective. A true 1/z divide puts
// the bowler at 0.41 against the batsman's 1.0, which reads as a toy rather
// than a man twenty metres away. Compressing the range keeps the depth cue
// without losing him. The pitch, creases and stumps stay honest.
function figureScale(progress) {
  return lerp(0.68, 1.12, depthT(progress));
}

// Vertical flight, in stump-heights. Two parabolas joined at the bounce:
// released around head height, falls to the turf exactly at `length`, then
// kicks back up by however much this delivery climbs. Because the ball must
// reach zero precisely at `length`, the release velocity is solved for rather
// than guessed — a fuller ball is pushed down harder out of the hand.
const RELEASE_HEIGHT = 2.2;
const FLIGHT_GRAVITY = 8.0;
const RESTITUTION    = 0.55;
const BASE_LIFT      = 22;   // the bounceLift that means "normal seam bounce"

function releaseVelocity(type) {
  return (0.5 * FLIGHT_GRAVITY * type.length * type.length - RELEASE_HEIGHT) / type.length;
}

// ── Lateral path ─────────────────────────────────────────────────────────────
// The ball ALWAYS arrives at `aim`, however violently it moved to get there.
// That decoupling is what lets swing and spin be enormous without changing how
// often the stumps are threatened — `aim` alone decides that. A third of the
// movement drifts through the air, the rest snaps off the pitch, which is what
// makes it dart rather than curve lazily.
// How wide of the stumps a bowler sprays it. The stumps are 11 units either
// side of middle, so the share of balls that threaten them is 11/spread —
// spinners are far more accurate, which is what makes missing one so costly.
const AIM_SPREAD = { pace: 27.5, spin: 15.5 };   // -> 40% pace, 71% spin
// How much of the movement happens through the air rather than off the pitch.
// This is what separates a swinger from a cutter: a swinger hoops on the way
// down and then holds its line off the deck, while a cutter or a spinner
// arrives straight and spits sideways the instant it lands. Per delivery via
// `airShare`; this is only the fallback.
const AIR_SHARE = 0.35;

function lateralAt(b, p) {
  const L = b.type.length;
  // A full toss never pitches, so there is no kick — all of it drifts.
  if (L >= 1) return b.aim - b.type.swingCurve * (1 - easeInOutSine(clamp(p, 0, 1)));
  const share = b.type.airShare ?? AIR_SHARE;
  // Swing accelerates: the ball tracks close to straight out of the hand and
  // hooks late, rather than drifting evenly the whole way down. Without this
  // a big swinger leaves the bowler's hand already yards wide of him.
  const air = Math.pow(clamp(p / L, 0, 1), 2.2) * share;
  const off = easeOutCubic(clamp((p - L) / (1 - L), 0, 1)) * (1 - share);
  return b.aim - b.type.swingCurve * (1 - air - off);
}

function ballHeight(type, p) {
  const L = type.length;
  const v0 = releaseVelocity(type);
  if (p <= L) return Math.max(0, RELEASE_HEIGHT + v0 * p - 0.5 * FLIGHT_GRAVITY * p * p);
  const impact = Math.abs(v0 - FLIGHT_GRAVITY * L);
  const vb = impact * RESTITUTION * (type.bounceLift / BASE_LIFT);
  const dp = p - L;
  return Math.max(0, vb * dp - 0.5 * FLIGHT_GRAVITY * dp * dp);
}

function updateHud() {
  scoreLabelEl.textContent  = battingTeam().code;
  targetLabelEl.textContent = bowlingTeam().code;
  scoreValue.textContent = `${GAME.score}/${GAME.wickets}`;
  oversValue.textContent = `${toOvers(GAME.balls)} (${toOvers(GAME.maxBalls)})`;
  ballsValue.textContent = GAME.state === "menu" ? "–/–" : `${GAME.otherTeamScore}/${GAME.otherTeamWickets}`;
  const overSlots = Array.from({ length: 6 }, (_, i) => GAME.currentOverBalls[i] ?? "–");
  lastBallValue.textContent = overSlots.join("  ");
  if (GAME.state === "menu") {
    bowlerValue.innerHTML = "–";
  } else {
    const b = currentBowler();
    bowlerValue.innerHTML =
      `<span class="bowler-name">${escapeHtml(b.name)}</span>` +
      `<span class="bowler-kind">${BOWLER_LABEL[b.type]}</span>`;
  }
  if (GAME.state === "menu") {
    batsmenValue.innerHTML = "–";
  } else {
    const s  = GAME.strikerIdx;
    const ns = GAME.nonStrikerIdx;
    batsmenValue.innerHTML =
      `<div class="batsman-row">` +
        `<span class="bat-name">${escapeHtml(TEAM.players[s].name)}<span class="striker-mark">*</span></span>` +
        `<span class="bat-runs">${GAME.batterRuns[s]}</span>` +
      `</div>` +
      `<div class="batsman-row">` +
        `<span class="bat-name">${escapeHtml(TEAM.players[ns].name)}</span>` +
        `<span class="bat-runs">${GAME.batterRuns[ns]}</span>` +
      `</div>`;
  }
}

function resetGame() {
  GAME.otherTeamScore   = Math.floor(Math.random() * 41) + 79;
  GAME.otherTeamWickets = Math.floor(Math.random() * 3);
  GAME.score = 0;
  GAME.balls = 0;
  GAME.wickets = 0;
  GAME.lastBallText = "Waiting…";
  GAME.currentOverBalls = [];
  GAME.message = "";
  GAME.messageTimer = 0;
  GAME.impacts = [];
  GAME.confetti = [];
  GAME.trails = [];
  GAME.fieldMarkers = [];
  GAME.pitchMarks = [];
  GAME.shotTimingScore = null;
  GAME.shotTimingOffsetNorm = 0;
  striker.swingSide = null;
  striker.swingTimer = 0;
  wicketAnim.active = false;
  wicketAnim.pieces = [];
  ball = null;
  spawnCooldown = 0.7;
  GAME.paused = false;
  GAME.finishResult = null;
  GAME.strikerIdx     = 0;
  GAME.nonStrikerIdx  = 1;
  GAME.nextBatsmanIdx = 2;
  GAME.batterRuns     = [0, 0, 0, 0, 0];
  GAME.batterBalls    = [0, 0, 0, 0, 0];
  GAME.batterFours    = [0, 0, 0, 0, 0];
  GAME.batterSixes    = [0, 0, 0, 0, 0];
  GAME.battedOut      = [false, false, false, false, false];
  GAME.dismissals     = [null, null, null, null, null];
  GAME.state = "playing";
  overlay.classList.remove("show");
  updateHud();
}

function postMessage(text, color = "#ffffff", duration = 1.0) {
  GAME.message = text;
  GAME.messageColor = color;
  GAME.messageTimer = duration;
}

function chooseDelivery() {
  // Weighted pick, so the rubbish ball stays a treat rather than a staple.
  const book = repertoire(currentBowler().type);
  const total = book.reduce((s, d) => s + (d.weight ?? 1), 0);
  let r = Math.random() * total;
  const type = book.find(d => (r -= (d.weight ?? 1)) <= 0) ?? book[book.length - 1];
  return {
    type,
    t: 0,
    elapsed: 0,
    releaseTime: performance.now() / 1000,
    aim: rand(-AIM_SPREAD[type.bowler], AIM_SPREAD[type.bowler]),   // where it arrives
    x: pitch.centerX,
    y: pitch.topY,
    worldLateral: 0,
    radius: 9.2,
    seamRot: rand(0, Math.PI * 2),
    judged: false,
    hit: false,
    shotSide: null,
    quality: 0,
    vx: 0,
    vy: 0,
    life: 0,
    justBounced: false,
  };
}

function spawnBall() {
  if (GAME.state !== "playing") return;
  if (GAME.balls >= GAME.maxBalls || GAME.wickets >= GAME.maxWickets) return;
  ball = chooseDelivery();
  GAME.shotTimingScore = null;
  GAME.shotTimingOffsetNorm = 0;
  GAME.shotWrongSide = false;
  updateHud();
}

function addTrail(x, y, r) {
  GAME.trails.push({ x, y, r, life: 0.20, maxLife: 0.20 });
}

function addImpact(x, y, count = 8, color = "224,193,140") {
  for (let i = 0; i < count; i++) {
    GAME.impacts.push({
      x, y, vx: rand(-90, 90), vy: rand(-130, 15), size: rand(4, 12),
      life: rand(0.35, 0.8), maxLife: rand(0.35, 0.8), color,
    });
  }
}

function addConfetti(x, y, count = 16) {
  const palette = ["#ffffff", "#ffe58a", "#97f4b8", "#7cc0ff"];
  for (let i = 0; i < count; i++) {
    GAME.confetti.push({
      x, y, vx: rand(-260, 260), vy: rand(-330, -100), rot: rand(0, Math.PI * 2),
      vr: rand(-10, 10), size: rand(4, 10), life: rand(0.9, 1.6),
      maxLife: rand(0.9, 1.6), color: palette[Math.floor(Math.random() * palette.length)],
    });
  }
}

// Plant the SIX/FOUR shout where the ball actually finished, not at a random
// spot on that side of the ground.
function addFieldMarker(spot, runs) {
  GAME.fieldMarkers.push({
    x: clamp(spot.x, 90, W - 90), y: clamp(spot.y, 360, H - 140),
    text: runs === 6 ? "SIX" : "FOUR", life: 1.4, maxLife: 1.4,
  });
}

function startWicketAnimation(hitX, hitY) {
  wicketAnim.active = true;
  wicketAnim.timer = 1.1;
  wicketAnim.pieces = [];
  const stumpBase = project(STUMP_PROGRESS, 0);
  const s = stumpBase.scale;
  const spacing = 11 * s;
  const stumpH = 40 * s;
  const parts = [
    { x: stumpBase.x - spacing, y: stumpBase.y - stumpH / 2, w: 5, h: stumpH, rot: 0 },
    { x: stumpBase.x, y: stumpBase.y - stumpH / 2, w: 5, h: stumpH, rot: 0 },
    { x: stumpBase.x + spacing, y: stumpBase.y - stumpH / 2, w: 5, h: stumpH, rot: 0 },
    { x: stumpBase.x - spacing / 2, y: stumpBase.y - stumpH + 1, w: spacing, h: 4, rot: 0.08 },
    { x: stumpBase.x + spacing / 2, y: stumpBase.y - stumpH + 2, w: spacing, h: 4, rot: -0.08 },
  ];
  for (const p of parts) {
    wicketAnim.pieces.push({
      x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot,
      vx: rand(-180, 180) + (p.x - hitX) * 1.2, vy: rand(-320, -160), vr: rand(-5, 5),
    });
  }
  addImpact(hitX, hitY, 16, "240,223,192");
  addImpact(hitX, hitY, 8, "255,70,70");
}

// Now that height is real, "would have hit" means all three dimensions: far
// enough down the pitch, straight enough, AND under the top of the stumps. A
// bouncer that beats you sails over — it can't bowl you, and it can't be LBW.
const STUMP_TOP = 1.0;   // in stump-heights, by definition
const PAD_TOP   = 0.62;  // above this the ball is missing the pads

function wouldHitStumps(ballObj) {
  return ballObj.t >= 0.935
      && Math.abs(ballObj.worldLateral) <= 11
      && ballHeight(ballObj.type, STUMP_PROGRESS) <= STUMP_TOP;
}

// Bowled or LBW? If the batsman threw the bat at it and the ball was low
// enough to strike the pad on the way through, the pad got there first.
// Leave it alone, or get beaten by one above pad height, and it's your stumps.
function dismissalKind(played) {
  const h = ballHeight(ball.type, STUMP_PROGRESS);
  return played && h <= PAD_TOP ? "lbw" : "bowled";
}

function computeTiming(pressTime, type) {
  const delta = pressTime - type.idealTime;
  const absDelta = Math.abs(delta);
  const ratio = clamp(absDelta / type.scoringWindow, 0, 1);
  const score = Math.round((1 - ratio) * 100);
  const offsetNorm = clamp(delta / type.scoringWindow, -1, 1); // -1 top early, +1 bottom late
  return { delta, absDelta, score, offsetNorm };
}

function judgeShot(side) {
  if (!ball || ball.hit || ball.judged || GAME.state !== "playing") return;

  const pressTime = ball.elapsed;
  const timing = computeTiming(pressTime, ball.type);
  GAME.shotTimingScore = timing.score;
  GAME.shotTimingOffsetNorm = timing.offsetNorm;
  // The meter plots timing alone, so a perfectly timed shot on the WRONG side
  // would otherwise sit in the six band while paying one. Flag it so the
  // marker and the banner can both say what actually went wrong.
  GAME.shotWrongSide = side !== ball.type.preferredSide;

  ball.judged = true;
  ball.shotSide = side;

  if (side !== ball.type.preferredSide) {
    // Wrong side: timing good enough for 2+ still nicks a single, but no
    // boundary scoring. Derived from TIERS so it tracks the run cascade.
    if (tierForScore(timing.score).runs >= 2) {
      // Naming the mistake is a practice-mode aid. Blind, you just get a single
      // and have to work out why for yourself.
      resolveConnected(side, 1,
        GAME.practiceMode ? WRONG_SIDE.text   : WRONG_SIDE.blindText,
        GAME.practiceMode ? WRONG_SIDE.banner : undefined);
    } else {
      ball.pendingResult = "miss";
      ball.pendingText = WRONG_SIDE.missText;
    }
    return;
  }

  if (timing.absDelta > ball.type.scoringWindow) {
    ball.pendingResult = "miss";
    ball.pendingText = timing.delta < 0 ? "Too early" : "Too late";
    return;
  }

  const tier = tierForScore(timing.score);
  if (tier.runs === 0) {
    ball.pendingResult = "miss";
    ball.pendingText = tier.text;
    return;
  }

  resolveConnected(side, tier.runs, tier.text);
}

// The bat connected. Where it lands decides whether it's runs or a catch — a
// mistime drops short and square, which is exactly where the ring is standing,
// while a well-struck one carries over them. Nothing is rolled: the shot flies
// to a real spot and is caught only if somebody is there.
function resolveConnected(side, runs, text, banner) {
  const landing = shotLanding(side, runs);
  launchHit(runs, runs <= 2, landing);
  const fielder = landing.dist < 1.0 ? fielderAt(landing) : null;
  if (fielder) {
    ball.caughtBy = fielder;                              // taken on arrival
    ball.catchAt = fieldPos(fielder.angle, fielder.dist);
    return;
  }
  resolveRuns(runs, text, banner);
}

function rotateStrike() {
  const tmp       = GAME.strikerIdx;
  GAME.strikerIdx    = GAME.nonStrikerIdx;
  GAME.nonStrikerIdx = tmp;
}

function resolveRuns(runs, text, banner) {
  GAME.batterRuns[GAME.strikerIdx]  += runs;
  GAME.batterBalls[GAME.strikerIdx] += 1;
  if (runs === 4) GAME.batterFours[GAME.strikerIdx] += 1;
  if (runs === 6) GAME.batterSixes[GAME.strikerIdx] += 1;
  GAME.score += runs;
  GAME.balls += 1;
  GAME.lastBallText = runs ? `${runs} runs · ${text}` : text;
  if ((GAME.balls - 1) % 6 === 0) GAME.currentOverBalls = [];
  GAME.currentOverBalls.push(runs === 0 ? "·" : String(runs));
  if (runs % 2 === 1)       rotateStrike();  // odd runs cross the batsmen
  if (GAME.balls % 6 === 0) rotateStrike();  // end of over always rotates
  updateHud();
  const tier = TIERS.find(t => t.runs === runs);
  // A null banner (the dot tier) flashes nothing, but still runs the timer so
  // the explanation line underneath gets its moment.
  postMessage(banner ?? RUN_BANNER[runs] ?? "",
              banner ? WRONG_SIDE.color : (tier?.color ?? "#f5f7fb"),
              runs >= 4 ? 1.2 : 0.9);
  maybeFinish();
}

// Every way of losing your wicket funnels through here. `kind` only changes
// the presentation — the stumps explode when they were actually hit.
const DISMISSAL_BANNER = {
  bowled: "BOWLED",
  lbw:    "LBW",
  caught: "CAUGHT",
};

function resolveWicket(text, hitX, hitY, kind = "bowled") {
  GAME.wickets += 1;
  GAME.balls += 1;
  GAME.lastBallText = `WICKET · ${text}`;
  if ((GAME.balls - 1) % 6 === 0) GAME.currentOverBalls = [];
  GAME.currentOverBalls.push("W");
  GAME.batterBalls[GAME.strikerIdx] += 1;
  GAME.battedOut[GAME.strikerIdx]    = true;
  GAME.dismissals[GAME.strikerIdx]   = kind;
  GAME.strikerIdx     = GAME.nextBatsmanIdx;
  GAME.nextBatsmanIdx += 1;
  if (GAME.balls % 6 === 0) rotateStrike();  // end of over after wicket
  updateHud();
  postMessage(DISMISSAL_BANNER[kind], "#ff9d9d", 1.3);
  if (kind === "bowled") startWicketAnimation(hitX, hitY);
  else                   addImpact(hitX, hitY, 14, "255,120,120");
  ball = null;
  spawnCooldown = 0.85;
  maybeFinish();
}

// The bat missed — swung too early, too late, on the wrong side, or never
// swung at all. All that's left is whether the ball carries on into the
// stumps, and that can only be asked HERE, once the ball has actually got
// there. Asking it at press time (which is what judgeShot used to do) always
// answered "no", because the ball was still halfway up the pitch.
function resolveMiss(text, played = true) {
  if (wouldHitStumps(ball)) {
    const kind = dismissalKind(played);
    const how  = kind === "lbw" ? "struck on the pad" : "bowled";
    resolveWicket(`${text} · ${how}`, ball.x, ball.y, kind);
  } else {
    resolveRuns(0, `${text} · ${played ? "beaten" : "dot ball"}`);
    ball = null;
    spawnCooldown = 0.55;
  }
}

// A connected shot that dropped straight to a fielder.
function resolveCaught(fielder, hitX, hitY) {
  resolveWicket(`Caught at ${fielder.name}`, hitX, hitY, "caught");
}

function maybeFinish() {
  if (GAME.score > GAME.otherTeamScore) {
    GAME.state = "finishing";
    GAME.finishResult = {
      type: "win",
      ballsLeft: GAME.maxBalls - GAME.balls,
      wicketsLeft: GAME.maxWickets - GAME.wickets,
    };
    return;
  }
  if (GAME.balls >= GAME.maxBalls || GAME.wickets >= GAME.maxWickets) {
    GAME.state = "finishing";
    GAME.finishResult = GAME.score === GAME.otherTeamScore
      ? { type: "tie" }
      : { type: "loss", runsShort: GAME.otherTeamScore - GAME.score, allOut: GAME.wickets >= GAME.maxWickets };
  }
}

function showFinishOverlay() {
  GAME.state = "over";
  showScorecardPanel(GAME.finishResult);
  overlay.classList.add("show");
}

// Send the ball to where shotLanding() said it goes, so what you watch and
// what the scorebook says are the same event. Flight time is fixed and the
// arc is solved from it, which keeps a lofted mistime hanging long enough to
// be caught.
function launchHit(runs, grounded, landing) {
  if (!ball) return;
  ball.hit = true;
  const target = fieldPos(landing.angle, Math.min(landing.dist, 1.12));
  const flight = grounded ? 0.72 : lerp(0.95, 1.5, clamp(landing.dist, 0, 1));
  ball.vx = (target.x - ball.x) / flight;
  ball.gravity = grounded ? 1500 : 900;
  // vy solved so the ball reaches target.y exactly at t = flight
  ball.vy = (target.y - ball.y) / flight - 0.5 * ball.gravity * flight;
  ball.drag = 1;
  ball.life = flight;
  if (runs >= 4) {
    addConfetti(ball.x, ball.y - 10, runs === 6 ? 28 : 16);
    addFieldMarker(target, runs);
  }
}

function registerShot(side) {
  if (GAME.state !== "playing") return;
  // Delay the visual swing by 0.3s so it stays in sync with ball arrival
  setTimeout(() => {
    striker.swingSide = side;
    striker.swingTimer = 0.34;
  }, 300);
  if (side === "leg") {
    flashLeg = 0.16;
    legBtn.classList.add("active");
    setTimeout(() => legBtn.classList.remove("active"), 120);
  } else {
    flashOff = 0.16;
    offBtn.classList.add("active");
    setTimeout(() => offBtn.classList.remove("active"), 120);
  }
  judgeShot(side);
}

function updateBall(dt) {
  if (!ball) {
    updateHud();
    return;
  }

  ball.elapsed += dt;

  if (ball.hit) {
    ball.life -= dt;
    const grav = ball.gravity ?? 1260;
    const drag = ball.drag ?? 0.52;
    ball.vy += grav * dt;
    ball.x += ball.vx * dt * drag;
    ball.y += ball.vy * dt * drag;
    ball.seamRot += 16 * dt;
    addTrail(ball.x, ball.y, 7);
    // The catch is taken at the moment the ball reaches the fielder, so you
    // watch it hang there before it goes into the hands.
    if (ball.caughtBy && ball.life <= 0 && GAME.state === "playing") {
      resolveCaught(ball.caughtBy, ball.catchAt.x, ball.catchAt.y);
      return;
    }
    if (ball.life <= 0 || ball.x < -200 || ball.x > W + 200 || ball.y > H + 120) {
      ball = null;
      spawnCooldown = 0.7;
    }
    return;
  }

  // Convert actual elapsed seconds into visual travel progress.
  const fullTravelTime = ball.type.idealTime + 0.18;
  ball.t = clamp(ball.elapsed / fullTravelTime, 0, 1.12);

  const p = clamp(ball.t, 0, 1.1);
  ball.worldLateral = lateralAt(ball, p);
  ball.height = ballHeight(ball.type, p);

  const pos = project(p, ball.worldLateral, ball.height);
  ball.x = pos.x;
  ball.y = pos.y;
  ball.groundY = pos.groundY;
  ball.radius = lerp(5.4, 14.2, depthT(p));

  ball.seamRot += 15 * dt;
  addTrail(ball.x, ball.y, ball.radius * 0.55);

  if (!ball.justBounced && p >= ball.type.length && ball.type.length < 1) {
    ball.justBounced = true;
    const spot = project(ball.type.length, ball.worldLateral);
    addImpact(spot.x, spot.groundY, 14, "214,176,124");
    GAME.pitchMarks.push({ x: spot.x, y: spot.groundY, r: ball.radius * 0.9, life: 2.2, maxLife: 2.2 });
  }

  if (ball.elapsed > fullTravelTime + 0.02) {
    if (ball.judged && ball.pendingResult) {
      if (GAME.state !== "playing") {
        ball = null;
        return;
      }
      resolveMiss(ball.pendingText);
    } else if (!ball.judged) {
      GAME.shotTimingScore = 0;
      GAME.shotTimingOffsetNorm = 1;
      resolveMiss("Left it", false);
    } else {
      ball = null;
      spawnCooldown = 0.55;
    }
  }
}

function updateEffects(dt) {
  for (let i = GAME.impacts.length - 1; i >= 0; i--) {
    const p = GAME.impacts[i];
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 180 * dt;
    if (p.life <= 0) GAME.impacts.splice(i, 1);
  }
  for (let i = GAME.confetti.length - 1; i >= 0; i--) {
    const c = GAME.confetti[i];
    c.life -= dt; c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 720 * dt; c.rot += c.vr * dt;
    if (c.life <= 0) GAME.confetti.splice(i, 1);
  }
  for (let i = GAME.trails.length - 1; i >= 0; i--) {
    const t = GAME.trails[i];
    t.life -= dt;
    if (t.life <= 0) GAME.trails.splice(i, 1);
  }
  for (let i = GAME.fieldMarkers.length - 1; i >= 0; i--) {
    const f = GAME.fieldMarkers[i];
    f.life -= dt; f.y -= 24 * dt;
    if (f.life <= 0) GAME.fieldMarkers.splice(i, 1);
  }
  for (let i = GAME.pitchMarks.length - 1; i >= 0; i--) {
    GAME.pitchMarks[i].life -= dt;
    if (GAME.pitchMarks[i].life <= 0) GAME.pitchMarks.splice(i, 1);
  }
  if (wicketAnim.active) {
    wicketAnim.timer -= dt;
    wicketAnim.pieces.forEach((p) => {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 760 * dt; p.rot += p.vr * dt;
    });
    if (wicketAnim.timer <= 0) {
      wicketAnim.active = false;
      wicketAnim.pieces = [];
    }
  }
  if (flashLeg > 0) flashLeg -= dt;
  if (flashOff > 0) flashOff -= dt;
  if (striker.swingTimer > 0) striker.swingTimer -= dt;
  else striker.swingSide = null;
  striker.poseTime += dt * 5.3;
  if (GAME.messageTimer > 0) GAME.messageTimer -= dt;
}

function update(dt) {
  if ((GAME.state === "playing" || GAME.state === "finishing") && !GAME.paused) {
    if (!ball) {
      if (GAME.state === "finishing") {
        showFinishOverlay();
      } else {
        spawnCooldown -= dt;
        if (spawnCooldown <= 0) spawnBall();
      }
    } else {
      updateBall(dt);
    }
  }
  updateEffects(dt);
}

function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#6da8ff");
  g.addColorStop(0.23, "#9fd8ff");
  g.addColorStop(0.46, "#a8d48e");
  g.addColorStop(1, "#4d8d47");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const sun = ctx.createRadialGradient(W - 170, 100, 10, W - 170, 100, 80);
  sun.addColorStop(0, "rgba(255,252,210,0.95)");
  sun.addColorStop(1, "rgba(255,252,210,0)");
  ctx.fillStyle = sun;
  ctx.beginPath(); ctx.arc(W - 170, 100, 80, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 7; i++) drawCloud(140 + i * 190, 78 + (i % 2) * 18, 0.8 + (i % 3) * 0.14);
}

function drawCloud(x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  [[0,0,28],[28,-11,30],[57,-2,23],[30,12,31]].forEach(([cx, cy, r]) => {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  });
  ctx.restore();
}

function drawStands() {
  ctx.fillStyle = "#2d4769";
  ctx.fillRect(0, 205, W, 95);
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 125; i++) {
      const x = i * (W / 124);
      const y = 219 + row * 19 + Math.sin(i * 0.65 + row) * 1.6;
      ctx.fillStyle = `hsl(${(row * 30 + i * 9) % 360} 45% ${55 + row * 3}%)`;
      ctx.beginPath(); ctx.arc(x, y, 3.8, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.fillStyle = "#ddeaf7"; ctx.fillRect(0, 301, W, 7);
  ctx.fillStyle = "#5a9047"; ctx.fillRect(0, 308, W, 50);
}

function drawOutfield() {
  const g = ctx.createRadialGradient(W / 2, H * 0.80, 130, W / 2, H * 0.83, 760);
  g.addColorStop(0, "#7fc46b"); g.addColorStop(1, "#3c7b39");
  ctx.fillStyle = g; ctx.fillRect(0, 340, W, H - 340);
  ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 2;
  for (let i = 0; i < 11; i++) {
    ctx.beginPath(); ctx.moveTo(0, 405 + i * 30); ctx.lineTo(W, 405 + i * 30 + Math.sin(i * 1.1) * 8); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.34)"; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(W / 2, H + 190, 540, Math.PI * 1.10, Math.PI * 1.90); ctx.stroke();
}

function drawPitch() {
  const topHalf = pitch.widthTop / 2;
  const botHalf = pitch.widthBottom / 2;
  ctx.fillStyle = "#c99e64";
  ctx.beginPath();
  ctx.moveTo(pitch.centerX - topHalf, pitch.topY);
  ctx.lineTo(pitch.centerX + topHalf, pitch.topY);
  ctx.lineTo(pitch.centerX + botHalf, pitch.bottomY);
  ctx.lineTo(pitch.centerX - botHalf, pitch.bottomY);
  ctx.closePath(); ctx.fill();
  const g = ctx.createLinearGradient(0, pitch.topY, 0, pitch.bottomY);
  g.addColorStop(0, "rgba(255,255,255,0.07)");
  g.addColorStop(1, "rgba(0,0,0,0.07)");
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.09)"; ctx.lineWidth = 2.4;
  for (let i = 0; i <= 9; i++) {
    const p = i / 9; const a = project(p, -100); const b = project(p, 100);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  drawCrease(0.11); drawCrease(STUMP_PROGRESS);
}

// A scuff where the ball pitched — lingers a moment so you can see the length
// the bowler is hitting.
function drawPitchMarks() {
  for (const m of GAME.pitchMarks) {
    ctx.save();
    ctx.globalAlpha = clamp(m.life / m.maxLife, 0, 1) * 0.4;
    ctx.fillStyle = "#6b4a24";
    ctx.beginPath();
    ctx.ellipse(m.x, m.y, m.r * 1.5, m.r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawCrease(progress) {
  const a = project(progress, -86);
  const b = project(progress, 86);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = lerp(1.4, 4.6, progress);
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
}

function drawStaticWickets(progress, scaleMul = 1) {
  const p = project(progress, 0);
  const s = p.scale * scaleMul;
  const h = 40 * s;
  const spacing = 11 * s;
  ctx.strokeStyle = "#f0dfc0";
  ctx.lineWidth = 4.2 * s;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath(); ctx.moveTo(p.x + i * spacing, p.y); ctx.lineTo(p.x + i * spacing, p.y - h); ctx.stroke();
  }
  ctx.lineWidth = 3 * s;
  ctx.beginPath();
  ctx.moveTo(p.x - spacing - 2, p.y - h + 2);
  ctx.lineTo(p.x, p.y - h + 1);
  ctx.lineTo(p.x + spacing + 2, p.y - h + 2);
  ctx.stroke();
}

function drawAnimatedWickets() {
  if (!wicketAnim.active) return;
  ctx.fillStyle = "#f0dfc0";
  for (const p of wicketAnim.pieces) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
  }
}

function drawFielders() {
  for (const f of FIELDERS) {
    const pos = fieldPos(f.angle, f.dist);
    const s = pos.scale;
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale(s, s);
    ctx.globalAlpha = 0.94;
    // shadow
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.beginPath(); ctx.ellipse(0, 2, 13, 4.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#12222f"; ctx.lineWidth = 5; ctx.lineCap = "round";
    ctx.fillStyle = "#f2c59d";
    ctx.beginPath(); ctx.arc(0, -44, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = bowlingTeam().color;
    ctx.fillRect(-8, -34, 16, 22);
    ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(-7, 0);
    ctx.moveTo(0, -12); ctx.lineTo(7, 0); ctx.stroke();
    ctx.restore();
  }
}

function drawBowler() {
  const run = ball ? easeInOutSine(clamp(ball.t * 0.82, 0, 1)) : easeInOutSine(clamp(1 - spawnCooldown / 1.05, 0, 1));
  // Sized for readability at the bowler's end, not strict perspective —
  // see figureScale(). Without any scaling at all he looms over the crowd.
  const s = figureScale(0.02);
  const x = pitch.centerX + Math.sin(performance.now() / 180) * 4;
  const y = pitch.bowlerY + run * 18 * s;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  const arm = ball ? Math.sin(Math.min(ball.t * 3.2, 1) * Math.PI * 1.06) : 0;
  ctx.strokeStyle = "#102235"; ctx.lineWidth = 8; ctx.lineCap = "round";
  ctx.fillStyle = "#f2c59d"; ctx.beginPath(); ctx.arc(0, -58, 16, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = bowlingTeam().color; ctx.fillRect(-15, -40, 30, 50);
  ctx.beginPath(); ctx.moveTo(0, -40); ctx.lineTo(0, 10); ctx.stroke();
  const swingArm = -10 + Math.sin(performance.now() / 140) * 7;
  const bowlArm  = -22 - arm * 40;
  ctx.beginPath();
  ctx.moveTo(0, -28); ctx.lineTo(-28, swingArm);
  ctx.moveTo(0, -28); ctx.lineTo(28, bowlArm); ctx.stroke();
  // Sleeves anchored to the top corners of the jersey square, which is drawn
  // at x -15..15, y -40..10 — so the shoulder seams sit at (±15, -38).
  const SH_X = 15, SH_Y = -38, SLV = 0.34;
  ctx.strokeStyle = bowlingTeam().accent; ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(-SH_X, SH_Y); ctx.lineTo(lerp(-SH_X, -28, SLV), lerp(SH_Y, swingArm, SLV));
  ctx.moveTo(SH_X, SH_Y);  ctx.lineTo(lerp(SH_X, 28, SLV),  lerp(SH_Y, bowlArm, SLV));
  ctx.stroke();
  ctx.strokeStyle = "#102235"; ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(0, 10); ctx.lineTo(-20, 52 + Math.sin(performance.now() / 140) * 8);
  ctx.moveTo(0, 10); ctx.lineTo(20, 52 - Math.sin(performance.now() / 140) * 8); ctx.stroke();
  ctx.restore();
}

function drawBatsman() {
  const x = striker.x;
  const y = project(BAT_PROGRESS).groundY + Math.sin(striker.poseTime) * 1.5;
  let batAngle = -0.58, bodyLean = 0, frontStep = 0;
  if (striker.swingSide === "leg") {
    const t = 1 - clamp(striker.swingTimer / 0.34, 0, 1);
    batAngle = lerp(-0.48, -2.4, easeOutCubic(t)); bodyLean = -14 * t; frontStep = -9 * t;
  } else if (striker.swingSide === "off") {
    const t = 1 - clamp(striker.swingTimer / 0.34, 0, 1);
    batAngle = lerp(-0.68, 0.46, easeOutCubic(t)); bodyLean = 14 * t; frontStep = 10 * t;
  }
  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = "#13263b"; ctx.lineWidth = 9; ctx.lineCap = "round";
  ctx.fillStyle = "#efc39a"; ctx.beginPath(); ctx.arc(0, -86, 16, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = battingTeam().color; ctx.fillRect(-20, -70, 40, 48);
  ctx.beginPath(); ctx.moveTo(0, -56); ctx.lineTo(bodyLean * 0.2, -12); ctx.stroke();
  const backArmX = -22 + bodyLean * 0.15, frontArmX = 22 + bodyLean * 0.3;
  ctx.beginPath();
  ctx.moveTo(0, -50); ctx.lineTo(backArmX, -18);
  ctx.moveTo(0, -50); ctx.lineTo(frontArmX, -23); ctx.stroke();
  // Sleeves hang off the top corners of the jersey square — the shoulders —
  // rather than sprouting from the middle of the stick figure. The jersey is
  // drawn at x -20..20, y -70..-22, so the seams sit at (±20, -68).
  const SHOULDER_X = 20, SHOULDER_Y = -68, SLEEVE = 0.34;
  ctx.strokeStyle = battingTeam().accent; ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(-SHOULDER_X, SHOULDER_Y);
  ctx.lineTo(lerp(-SHOULDER_X, backArmX, SLEEVE), lerp(SHOULDER_Y, -18, SLEEVE));
  ctx.moveTo(SHOULDER_X, SHOULDER_Y);
  ctx.lineTo(lerp(SHOULDER_X, frontArmX, SLEEVE), lerp(SHOULDER_Y, -23, SLEEVE));
  ctx.stroke();
  ctx.strokeStyle = "#13263b"; ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(0, -12); ctx.lineTo(-16 + frontStep * 0.2, 42);
  ctx.moveTo(0, -12); ctx.lineTo(18 + frontStep, 44); ctx.stroke();
  ctx.save(); ctx.translate(20 + bodyLean * 0.55, -36); ctx.rotate(batAngle);
  const batGrad = ctx.createLinearGradient(0, -78, 0, 20);
  batGrad.addColorStop(0, "#e7c38e"); batGrad.addColorStop(1, "#b5874a");
  ctx.fillStyle = batGrad; roundRect(ctx, -5, -78, 15, 94, 5); ctx.fill();
  ctx.fillStyle = "#8b5b2c"; ctx.fillRect(-5, 10, 15, 12);
  ctx.restore(); ctx.restore();
}

function drawBall() {
  if (!ball) return;
  for (const t of GAME.trails) {
    const a = clamp(t.life / t.maxLife, 0, 1) * 0.22;
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2); ctx.fill();
  }
  // Ground shadow. It sits on the turf directly under the ball, so the gap
  // that opens between ball and shadow is what reads as height — and the two
  // meeting is what reads as the bounce.
  if (!ball.hit && ball.groundY !== undefined) {
    const lift = Math.max(0, ball.groundY - ball.y);
    const spread = 1 + lift / 150;
    ctx.save();
    ctx.globalAlpha = clamp(0.42 - lift / 520, 0.08, 0.42);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(ball.x, ball.groundY, ball.radius * 1.45 * spread, ball.radius * 0.52 * spread, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.save(); ctx.translate(ball.x, ball.y); ctx.rotate(ball.seamRot);
  const grad = ctx.createRadialGradient(-2, -3, 2, 0, 0, ball.radius * 1.35);
  grad.addColorStop(0, ball.type.color1); grad.addColorStop(1, ball.type.color2);
  ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(0, 0, ball.radius, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#f7ddcf"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, ball.radius * 0.58, -1.1, 1.1); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, ball.radius * 0.58, Math.PI - 1.1, Math.PI + 1.1); ctx.stroke();
  ctx.restore();
}

function drawEffects() {
  for (const p of GAME.impacts) {
    const alpha = clamp(p.life / p.maxLife, 0, 1) * 0.5;
    ctx.fillStyle = `rgba(${p.color},${alpha})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.2 + (1 - alpha)), 0, Math.PI * 2); ctx.fill();
  }
  for (const c of GAME.confetti) {
    const a = clamp(c.life / c.maxLife, 0, 1);
    ctx.save(); ctx.globalAlpha = a; ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    ctx.fillStyle = c.color; ctx.fillRect(-c.size / 2, -c.size / 2, c.size, c.size * 0.6); ctx.restore();
  }
  for (const f of GAME.fieldMarkers) {
    const a = clamp(f.life / f.maxLife, 0, 1);
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = "center";
    ctx.font = "900 28px Inter, sans-serif";
    ctx.fillStyle = f.text === "SIX" ? "#ffe58a" : "#97f4b8";
    ctx.fillText(f.text, f.x, f.y); ctx.restore();
  }
}

function drawShotZones() {
  ctx.save();
  ctx.globalAlpha = 0.11 + flashLeg * 0.68; ctx.fillStyle = "#97f4b8";
  ctx.beginPath();
  ctx.moveTo(175, 670); ctx.quadraticCurveTo(370, 455, 595, 480); ctx.quadraticCurveTo(435, 545, 250, 720);
  ctx.closePath(); ctx.fill(); ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.11 + flashOff * 0.68; ctx.fillStyle = "#7cc0ff";
  ctx.beginPath();
  ctx.moveTo(W - 175, 670); ctx.quadraticCurveTo(W - 370, 455, W - 595, 480); ctx.quadraticCurveTo(W - 435, 545, W - 250, 720);
  ctx.closePath(); ctx.fill(); ctx.restore();
}

function drawDeliveryBadge() {
  // Practice-mode only: naming the delivery gives away both the correct side
  // and roughly when to swing, so in a real innings you have to read the ball.
  if (!ball || !GAME.practiceMode) return;
  ctx.fillStyle = "rgba(6,16,25,0.34)";
  roundRect(ctx, W / 2 - 140, 18, 280, 62, 16); ctx.fill();
  ctx.textAlign = "center"; ctx.fillStyle = "#f7fafc";
  ctx.font = "800 22px Inter, sans-serif"; ctx.fillText(ball.type.name, W / 2, 40);
  ctx.fillStyle = "rgba(247,250,252,0.82)"; ctx.font = "15px Inter, sans-serif"; ctx.fillText(ball.type.desc, W / 2, 58);
  // preferred side hint
  const sideLabel = ball.type.preferredSide === "leg" ? "← LEG SIDE" : "OFF SIDE →";
  const sideColor = ball.type.preferredSide === "leg" ? "#97f4b8" : "#7cc0ff";
  ctx.fillStyle = sideColor;
  ctx.font = "800 12px Inter, sans-serif";
  ctx.fillText(sideLabel, W / 2, 73);
}

function drawCenterText() {
  if (GAME.messageTimer <= 0) return;
  const a = clamp(GAME.messageTimer / 1.2, 0, 1);
  ctx.save(); ctx.globalAlpha = a; ctx.textAlign = "center";
  if (GAME.message) {
    ctx.font = "900 50px Inter, sans-serif"; ctx.fillStyle = GAME.messageColor;
    ctx.fillText(GAME.message, W / 2, 136);
  }
  // Why it happened. This was already being written on every ball and then
  // thrown away, which is what made a perfectly timed 1 run so baffling.
  if (GAME.lastBallText) {
    ctx.font = "600 17px Inter, sans-serif";
    ctx.fillStyle = "rgba(247,250,252,0.78)";
    ctx.fillText(GAME.lastBallText, W / 2, 164);
  }
  ctx.restore();
}

function drawKeyHUD() {
  drawKeyBlock(24, H - 88, "←", "LEG", "#97f4b8", flashLeg > 0);
  drawKeyBlock(W - 164, H - 88, "→", "OFF", "#7cc0ff", flashOff > 0);
}

function drawKeyBlock(x, y, key, label, accent, active) {
  ctx.save(); ctx.translate(x, y);
  roundRect(ctx, 0, 0, 140, 56, 16);
  ctx.fillStyle = active ? "rgba(151,244,184,0.24)" : "rgba(6,16,25,0.36)";
  if (label === "OFF" && active) ctx.fillStyle = "rgba(124,192,255,0.24)";
  ctx.fill(); ctx.strokeStyle = active ? accent : "rgba(255,255,255,0.18)"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.font = "900 24px Inter, sans-serif"; ctx.textAlign = "left"; ctx.fillText(key, 16, 34);
  ctx.font = "700 14px Inter, sans-serif"; ctx.fillText(label, 52, 33); ctx.restore();
}

function drawTimingMeterRight() {
  const boxX = W - 110;
  const boxY = 110;
  const trackX = boxX + 16;
  const trackY = boxY + 52;
  const trackW = 78;
  const trackH = 380;

  // Background panel
  ctx.save();
  ctx.fillStyle = "rgba(6,16,25,0.52)";
  roundRect(ctx, boxX, boxY, trackW + 32, trackH + 68, 20);
  ctx.fill();

  // Header label
  ctx.textAlign = "center";
  ctx.font = "700 11px Inter, sans-serif";
  ctx.fillStyle = "rgba(247,250,252,0.55)";
  ctx.fillText("TIMING", boxX + (trackW + 32) / 2, boxY + 20);
  ctx.fillText("METER", boxX + (trackW + 32) / 2, boxY + 34);

  // Map offsetNorm (-1 early, 0 perfect, +1 late) → Y within track
  const normToY = (norm) => trackY + ((norm + 1) / 2) * trackH;
  const cx = trackX + trackW / 2;

  // Bands come straight from TIERS, so what the meter shows is by construction
  // what judgeShot() pays out. Each band is labelled with its run value.
  for (const b of METER_BANDS) {
    const y  = normToY(b.from);
    const bh = normToY(b.to) - y;
    ctx.fillStyle = b.tier.band;
    roundRect(ctx, trackX, y, trackW, bh, 6);
    ctx.fill();
    if (bh >= 13) {
      ctx.font = "700 10px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = b.tier === TIERS[0] ? "#1a1a1a" : "rgba(247,250,252,0.85)";
      ctx.fillText(b.tier.label, cx, y + bh / 2 + 3.5);
    }
  }

  // Determine what to show
  let markerNorm  = null;
  let markerColor = "#ffffff";

  if (GAME.shotTimingScore !== null) {
    markerNorm = GAME.shotTimingOffsetNorm;
    // The meter reads timing only. If the side was wrong the timing may have
    // been perfect and still paid one, so grey the marker out rather than let
    // it sit in the six band claiming a boundary you never had.
    markerColor = GAME.shotWrongSide ? WRONG_SIDE.color : tierForNorm(markerNorm).color;
  } else if (ball && !ball.hit && GAME.practiceMode) {
    const timing = computeTiming(ball.elapsed, ball.type);
    markerNorm = timing.offsetNorm;
    markerColor = "rgba(124,192,255,0.95)";
  }

  // Draw marker dot with glow
  if (markerNorm !== null) {
    const my = normToY(markerNorm);
    ctx.save();
    ctx.shadowColor = markerColor;
    ctx.shadowBlur = 10;
    ctx.fillStyle = markerColor;
    ctx.beginPath(); ctx.arc(cx, my, 9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, my, 9, 0, Math.PI * 2); ctx.stroke();
  }

  ctx.restore();
}

function drawVersionTag() {
  ctx.save();
  ctx.textAlign = "center";
  ctx.font = "700 13px Inter, sans-serif";
  ctx.fillStyle = "rgba(247,250,252,0.45)";
  ctx.fillText("v28", W / 2, H - 22);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawScene() {
  drawSky();
  drawStands();
  drawOutfield();
  drawShotZones();
  drawFielders();
  drawPitch();
  drawPitchMarks();
  drawStaticWickets(0.11);
  if (!wicketAnim.active) drawStaticWickets(STUMP_PROGRESS, 1);
  drawAnimatedWickets();
  drawBowler();
  drawEffects();
  drawBatsman();
  drawBall();
  drawDeliveryBadge();
  drawCenterText();
  drawKeyHUD();
  drawTimingMeterRight();
  drawVersionTag();
}

function loop(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.033);
  lastTime = now;
  update(dt);
  ctx.clearRect(0, 0, W, H);
  drawScene();
  requestAnimationFrame(loop);
}

window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") { e.preventDefault(); registerShot("leg"); }
  else if (e.key === "ArrowRight") { e.preventDefault(); registerShot("off"); }
  else if (e.key === "p" || e.key === "P") { togglePractice(); }
  else if (e.key === " ") { e.preventDefault(); togglePause(); }
});

canvas.addEventListener("pointerdown", (e) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const cx = (e.clientX - rect.left) * scaleX;
  const cy = (e.clientY - rect.top) * scaleY;
  const btn = drawTimingMeterRight._btn;
  if (btn && cx >= btn.x && cx <= btn.x + btn.w && cy >= btn.y && cy <= btn.y + btn.h) {
    GAME.practiceMode = !GAME.practiceMode;
  }
});

function togglePause() {
  if (GAME.state !== "playing") return;
  GAME.paused = !GAME.paused;
  pauseBtn.textContent = GAME.paused ? "▶ Resume" : "⏸ Pause";
  if (GAME.paused) {
    showScorecardPanel();
    overlay.classList.add("show");
  } else {
    overlay.classList.remove("show");
  }
}

function togglePractice() {
  GAME.practiceMode = !GAME.practiceMode;
  practiceModeBtn.textContent = GAME.practiceMode ? "Practice: ON" : "Practice: OFF";
  practiceModeBtn.classList.toggle("active", GAME.practiceMode);
}

document.querySelector(".brand").addEventListener("click", () => {
  if (GAME.state === "playing" && !GAME.paused) togglePause();
});

pauseBtn.addEventListener("click", togglePause);
practiceModeBtn.addEventListener("click", togglePractice);

function bindPress(el, side) {
  const fire = (e) => { e.preventDefault(); registerShot(side); };
  el.addEventListener("touchstart", fire, { passive: false });
  el.addEventListener("pointerdown", fire);
  el.addEventListener("mousedown", fire);
}

bindPress(legBtn, "leg");
bindPress(offBtn, "off");
overlay.addEventListener("click", e => {
  const id = e.target.id;
  if (id === "startBtn")                              resetGame();
  if (id === "viewTeamBtn" && GAME.state === "menu") showTeamPanel();
  if (id === "teamBackBtn")                           showIntroPanel();
  if (id === "restartBtn")                            resetGame();
  if (id === "resumeBtn")                             togglePause();
  if (id === "battingTeamUp")                         cycleTeam("batting", -1);
  if (id === "battingTeamDown")                       cycleTeam("batting", +1);
  if (id === "bowlingTeamUp")                         cycleTeam("bowling", -1);
  if (id === "bowlingTeamDown")                       cycleTeam("bowling", +1);
});

renderTeamPickers();
updateHud();
requestAnimationFrame(loop);