import {
  BAR, COLORS, CREAM, GOLD, INK, LIP, RED, TAU, TIMBER, WATER,
  crossbar, posts, toothedWheel, type Ramp,
} from './machineRigs';

/**
 * 1. ふりこ ベル (pendulum):
 * Lever nudges an upright over-centre red hammer -> swings down 180 deg by gravity ->
 * strikes 3 Newton's cradle balls -> end ball rings a hanging brass bell ->
 * swinging bell tips a pop-up flag.
 */
export function pendulumBell({ rig, length, floor }: Ramp, startHint?: number) {
  const start = Math.max(0.5, Math.min(length - 2.95, startHint ?? 0.6));
  const z = 1.02;
  const base = floor(start);
  const L = 0.54;
  const hx = start + 0.46;
  const hy = base + 1.16; // Hammer pivot; bottom of swing is base + 0.62.
  const bobTopY = base + 1.38;
  const bobL = 0.76; // Bob centres at base + 0.62, matching the hammer head at bottom-dead-centre.
  const lean = 0.14; // Hammer leans slightly left against its upper hinge stop.

  // Overhead gantry frame.
  const leftPostX = start + 0.22;
  const rightPostX = hx + 1.78;
  rig.frame.box(TIMBER, [(leftPostX + rightPostX) / 2, bobTopY + 0.08, z], [rightPostX - leftPostX + 0.22, 0.1, 0.24], { solid: false });
  posts(rig, leftPostX, bobTopY + 0.08, z + 0.16, floor(leftPostX));
  posts(rig, rightPostX, bobTopY + 0.08, z + 0.16, floor(rightPostX));

  // Trigger lever: crossbar pushes a light striker ball into the hammer stem just above its pivot.
  const axle = hy + 0.5;
  const pushY = hy + 0.26;
  const lever = rig.body('lever', [start, axle, 0], { drag: [0, 2.0] });
  crossbar(lever, 0, base - axle, 0, 0.008, RED);
  lever.rod(INK, [0, 0, (LIP + z) / 2], 0.048, z - LIP + 0.12, 'z', { solid: false, mass: 0.008 })
    .bar(RED, [0, 0, z], [0.22, pushY - axle, z], 0.032, { solid: false, mass: 0.006 })
    .ball(GOLD, [0.24, pushY - axle, z], 0.075, { mass: 0.016, friction: 0.06, cue: 'latch' });
  rig.hinge(rig.frame, lever, [start, axle, 0], 'z', [-0.45, 1.45]);
  rig.trigger = lever;
  posts(rig, start, axle + 0.04, 0.76, base);

  // Over-centre red pendulum hammer: rests at +lean (pointing up & slightly left),
  // once nudged past top-dead-centre it swings down 180 deg by gravity into bob0.
  const hammerR = 0.14;
  const hammer = rig.body('hammer', [hx, hy, z], { turn: [0, 0, lean], drag: [0, 0.05] });
  hammer.rod(INK, [0, L / 2, 0], 0.032, L, 'y', { mass: 0.014, friction: 0.06 })
    .ball(RED, [0, L, 0], hammerR, { mass: 0.22, bounce: 0.94, friction: 0.01, cue: 'relay' })
    .rod(GOLD, [0, L, 0], hammerR * 0.55, hammerR * 2.08, 'z', { solid: false });
  rig.hinge(rig.frame, hammer, [hx, hy, z], 'z', [-Math.PI - 0.55, lean]);
  posts(rig, hx, hy, z + 0.16, floor(hx));

  // Newton's cradle: three colourful swinging balls.
  const bobR = 0.135;
  const pitch = bobR * 2 + 0.008;
  const firstBobX = hx + hammerR + bobR + 0.008;
  for (let i = 0; i < 3; i++) {
    const bx = firstBobX + i * pitch;
    const bob = rig.body('bob' + i, [bx, bobTopY, z], { drag: [0, 0.05] });
    bob.rod(INK, [0, -bobL / 2, 0], 0.022, bobL, 'y', { solid: false, mass: 0.006 })
      .ball([COLORS[2], COLORS[3], COLORS[4]][i], [0, -bobL, 0], bobR, { mass: 0.14, bounce: 0.94, friction: 0.01, cue: 'relay' });
    rig.hinge(rig.frame, bob, [bx, bobTopY, z], 'z', [-1.05, 1.2]);
  }

  // Hanging brass bell struck by bob2.
  const bellX = firstBobX + 2 * pitch + bobR + 0.16;
  const bell = rig.body('bell', [bellX, bobTopY, z], { drag: [0, 0.3] });
  bell.rod(INK, [0, -bobL * 0.44, 0], 0.024, bobL * 0.88, 'y', { solid: false, mass: 0.006 })
    .rod(GOLD, [0, -bobL, 0], 0.145, 0.26, 'y', { mass: 0.1, bounce: 0.78, friction: 0.05, cue: 'bell' })
    .rod(CREAM, [0, -bobL - 0.12, 0], 0.175, 0.05, 'y', { solid: false, mass: 0.01 })
    .ball(RED, [0, -bobL - 0.16, 0], 0.05, { solid: false });
  rig.hinge(rig.frame, bell, [bellX, bobTopY, z], 'z', [-0.7, 1.25]);

  // Over-centre pop-up flag tipped by the swinging bell.
  const flagX = bellX + 0.28;
  const flagBaseY = bobTopY - bobL - 0.26;
  const fLean = 0.07;
  const flag = rig.body('popflag', [flagX, flagBaseY, z], { turn: [0, 0, fLean], drag: [0, 1.1] });
  flag.rod(INK, [0, 0.28, 0], 0.026, 0.56, 'y', { mass: 0.006, friction: 0.08, cue: 'flag' })
    .box(COLORS[5], [0.16, 0.46, 0], [0.3, 0.22, 0.03], { solid: false, mass: 0.004 })
    .ball(GOLD, [0, 0.59, 0], 0.06, { mass: 0.018, cue: 'flag' });
  rig.hinge(rig.frame, flag, [flagX, flagBaseY, z], 'z', [-1.35, fLean]);
  posts(rig, flagX, flagBaseY, z + 0.12, floor(flagX));
}

/**
 * 2. てんびん カタパルト (seesaw):
 * Lever tips a heavy red weight down a glass chute -> strikes a seesaw ->
 * launches a golden star-ball up inside an enclosed glass arch onto an elevated chute ->
 * spins a 4-blade windmill and lands in a wooden catch box.
 */
export function seesawCatapult({ rig, length, floor }: Ramp, startHint?: number) {
  const start = Math.max(0.46, Math.min(length - 2.82, startHint ?? 0.5));
  const z = 1.06;
  const base = floor(start);

  // Anchor all vertical heights relative to the seesaw pivot so any ramp slope gives identical drop & launch.
  // True catapult leverage: short drop arm (0.36 m) launches the long star-ball arm (0.52 m, ratio 1.44x)!
  const dropX = start + 0.64;
  const sx = dropX + 0.36;
  const sy = Math.max(floor(sx) + 0.4, base + 0.22);

  // Upper shelf holding the heavy red weight ball (fixed drop height = 1.24 m above pivot).
  const rW = 0.14;
  const gap = 0.095;
  const railY = sy + 1.24;
  const seat = start + 0.24;
  const crest = seat + 0.045;
  const lipX = dropX - 0.18;
  const lift = Math.sqrt((rW + 0.025) ** 2 - gap ** 2);
  const dropSlope = 0.5;
  for (const dz of [-gap, gap]) {
    rig.frame
      .bar(INK, [seat - 0.15, railY - 0.003, z + dz], [crest, railY + 0.001, z + dz], 0.025, { friction: 0.18 })
      .bar(INK, [crest, railY + 0.001, z + dz], [lipX, railY - (lipX - crest) * dropSlope, z + dz], 0.025, { friction: 0.18 })
      .box(TIMBER, [seat - 0.16, railY + 0.07, z + dz], [0.04, 0.14, 0.04]);
  }
  posts(rig, seat, railY - 0.06, z + 0.14, base);

  // Trigger lever pushes the weight over the crest through the twin back-stop posts (zero initial contact).
  const axle = railY + 0.42;
  const lever = rig.body('lever', [start, axle, 0], { drag: [0, 2.4] });
  crossbar(lever, 0, base - axle, 0, 0.008, COLORS[1]);
  lever.rod(INK, [0, 0, (LIP + z) / 2], 0.048, z - LIP + 0.12, 'z', { solid: false, mass: 0.008 })
    .bar(COLORS[1], [0, 0, z], [0, railY + lift - axle, z], 0.032, { solid: false, mass: 0.006 })
    .ball(GOLD, [0, railY + lift - axle, z], 0.056, { mass: 0.015, friction: 0.08 });
  rig.hinge(rig.frame, lever, [start, axle, 0], 'z', [-0.45, 1.4]);
  rig.trigger = lever;
  posts(rig, start, axle + 0.05, 0.76, base);

  const weight = rig.body('weight', [seat - 0.005, railY + lift, z], { drag: [0.02, 0.04], bullet: true });
  weight.ball(RED, [0, 0, 0], rW, { mass: 0.48, friction: 0.14, bounce: 0.05, cue: 'weight' });

  // Vertical glass drop shaft above the left end of the seesaw; left wall extends below pivot so weight never escapes.
  const shaftBore = 0.175;
  const wall = 0.028;
  const shaftLow = sy + 0.26;
  const shaftHigh = railY + 0.22;
  const catchLow = sy - 0.26;
  for (const s of [-1, 1]) {
    rig.frame.box(WATER, [dropX, (catchLow + shaftHigh) / 2, z + s * (shaftBore + wall / 2)], [shaftBore * 2 + wall * 2, shaftHigh - catchLow, wall], { glass: true, friction: 0.02 });
  }
  rig.frame.box(WATER, [dropX + shaftBore + wall / 2, (shaftLow + shaftHigh) / 2, z], [wall, shaftHigh - shaftLow, shaftBore * 2], { glass: true, friction: 0.02 })
    .box(WATER, [dropX - shaftBore - wall / 2, (catchLow + railY - 0.15) / 2, z], [wall, railY - 0.15 - catchLow, shaftBore * 2], { glass: true, friction: 0.02 })
    .box(TIMBER, [dropX, catchLow, z], [shaftBore * 2 + wall * 2, 0.04, shaftBore * 2 + wall * 2], { friction: 0.5 });

  // Seesaw plank (left arm = 0.42, right arm = 0.62 -> strong catapult velocity amplification).
  const restAngle = -0.22;
  const plank = rig.body('plank', [sx, sy, z], { turn: [0, 0, restAngle], drag: [0, 0.16] });
  plank.box(TIMBER, [0.1, 0, 0], [1.06, 0.06, 0.34], { mass: 0.064, friction: 0.22, bounce: 0.14, cue: 'domino' })
    .box(COLORS[2], [0.62, 0.045, 0], [0.036, 0.08, 0.34], { mass: 0.004, friction: 0.08 })
    .box(RED, [-0.42, 0.06, 0], [0.04, 0.12, 0.34], { mass: 0.005, friction: 0.1 })
    .rod(GOLD, [0, 0, 0], 0.055, 0.42, 'z', { solid: false });
  rig.hinge(rig.frame, plank, [sx, sy, z], 'z', [restAngle, 0.36]);
  posts(rig, sx, sy, z + 0.22, floor(sx));

  // Light golden star-ball resting on the long right tip of the seesaw.
  const rS = 0.115;
  const tipD = 0.52;
  const sbX = sx + tipD * Math.cos(restAngle) - 0.145 * Math.sin(restAngle);
  const sbY = sy + tipD * Math.sin(restAngle) + 0.145 * Math.cos(restAngle);
  const starball = rig.body('starball', [sbX, sbY, z], { drag: [0.01, 0.02], bullet: true });
  starball.ball(GOLD, [0, 0, 0], rS, { mass: 0.04, friction: 0.03, bounce: 0.28, cue: 'relay' });

  // Enclosed glass launch arch + elevated chute + windmill + full catch box so the ball never escapes.
  // Upward-right angled glass deflector (/) has downward-right normal (+X, -Y), bouncing the rising ball straight onto the chute!
  const chuteStartX = sx + 0.64;
  const chuteEndX = sx + 1.22;
  const chuteY0 = sy + 0.3;
  const chuteY1 = sy + 0.1;
  const guideZ = rS + 0.045;
  const roofStartX = sx + 0.14;
  const roofStartY = sy + 0.52;
  const roofEndX = sx + 0.68;
  const topRoofY = sy + 0.98;
  const wx = chuteEndX + 0.17;
  const wy = chuteY1 - 0.15;
  const trayY = Math.min(floor(wx) + 0.04, wy - 0.38);
  const boxRightX = wx + 0.42;
  // Front & back glass panels span launch zone, chute, windmill and catch box.
  for (const s of [-1, 1]) {
    rig.frame.box(WATER, [(roofStartX + boxRightX) / 2, (trayY + topRoofY) / 2, z + s * (guideZ + wall / 2)],
      [boxRightX - roofStartX, topRoofY - trayY, wall], { glass: true, friction: 0.02 });
  }
  // Left launch baffle + upward-right deflector hood (/) + flat top closure + right wall.
  rig.frame.box(WATER, [roofStartX, (sy + 0.28 + roofStartY) / 2, z], [wall, roofStartY - (sy + 0.28), guideZ * 2], { glass: true, friction: 0.02 });
  const roofDx = roofEndX - roofStartX;
  const roofDy = topRoofY - roofStartY;
  rig.frame.box(WATER, [(roofStartX + roofEndX) / 2, (roofStartY + topRoofY) / 2, z],
    [Math.hypot(roofDx, roofDy), wall, guideZ * 2], { turn: [0, 0, Math.atan2(roofDy, roofDx)], glass: true, friction: 0.01, bounce: 0.42 })
    .box(WATER, [(roofEndX + boxRightX) / 2, topRoofY, z], [boxRightX - roofEndX, wall, guideZ * 2], { glass: true, friction: 0.02 })
    .box(WATER, [boxRightX, (trayY + topRoofY) / 2, z], [wall, topRoofY - trayY, guideZ * 2], { glass: true, friction: 0.04 });
  // Elevated wooden chute.
  const cDx = chuteEndX - chuteStartX, cDy = chuteY1 - chuteY0;
  rig.frame.box(COLORS[4], [(chuteStartX + chuteEndX) / 2, (chuteY0 + chuteY1) / 2, z],
    [Math.hypot(cDx, cDy), 0.05, guideZ * 2], { turn: [0, 0, Math.atan2(cDy, cDx)], friction: 0.03, cue: 'domino' });
  posts(rig, chuteEndX - 0.1, chuteY1, z + 0.2, floor(chuteEndX - 0.1));

  // 4-blade colourful pinwheel windmill driven by the rolling starball.
  const windmill = rig.body('windmill', [wx, wy, z], { drag: [0, 0.18] });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.35;
    const bx = 0.18 * Math.cos(a), by = 0.18 * Math.sin(a);
    windmill.box(COLORS[(i * 2) % 7], [bx, by, 0], [0.34, 0.035, 0.24], {
      turn: [0, 0, a], mass: 0.003, friction: 0.05, cue: 'windmill',
    });
  }
  windmill.rod(CREAM, [0, 0, 0], 0.075, 0.3, 'z', { solid: false, mass: 0.004 })
    .rod(INK, [0, 0, 0], 0.035, 0.42, 'z', { solid: false });
  rig.hinge(rig.frame, windmill, [wx, wy, z], 'z');
  posts(rig, wx, wy, z + 0.24, floor(wx));

  // Enclosed catch tray floor under the windmill and chute.
  rig.frame.box(TIMBER, [(sx + 0.65 + boxRightX) / 2, trayY, z], [boxRightX - (sx + 0.65), 0.05, guideZ * 2 + 0.04], { friction: 0.6, cue: 'dock' })
    .box(TIMBER, [sx + 0.66, trayY + 0.14, z], [0.05, 0.28, guideZ * 2], { friction: 0.4 });
}

/**
 * 3. ジグザグ ころころ ゲート (balltrack):
 * Lever releases a blue relay roller down a 3-tier zig-zag glass-fronted tower,
 * striking 3 chime bumpers (C-E-G) before dropping onto the crossing arm to lift the gate.
 */
export function ballTrackTower({ rig, length, floor }: Ramp) {
  const end = Math.min(length - 0.42, 4.15);
  const start = Math.max(0.42, end - 3.35);
  const z = 1.04;
  const base = floor(start);
  const py = floor(end) + 0.54;
  const lip = Math.max(py + 0.34, base + 0.34);

  // Roller diameter 0.23m; every tier drop leaves >= 0.34m vertical & 0.38m horizontal clearance.
  const r = 0.115;
  const innerZ = r + 0.045;
  const wall = 0.025;
  const xL = start + 0.24;
  const xR = end - 0.26;
  const yTop = lip + 1.32;

  // Starting seat + crest at the top-left of tier 1 with twin back-stop posts that let the striker pass cleanly.
  const seat = start + 0.23;
  const crest = seat + 0.042;
  const gap = 0.088;
  const lift = Math.sqrt((r + 0.02) ** 2 - gap ** 2);
  for (const dz of [-gap, gap]) {
    rig.frame
      .bar(INK, [seat - 0.135, yTop - 0.003, z + dz], [crest, yTop + 0.001, z + dz], 0.02, { friction: 0.15 })
      .box(TIMBER, [seat - 0.135, yTop + 0.07, z + dz], [0.04, 0.14, 0.04]);
  }

  // Trigger lever pushes the roller over the crest through the twin back-stop posts (zero initial contact).
  const axle = yTop + 0.42;
  const lever = rig.body('lever', [start, axle, 0], { drag: [0, 2.5] });
  crossbar(lever, 0, base - axle, 0, 0.01, COLORS[5]);
  lever.rod(INK, [0, 0, (LIP + z) / 2], 0.048, z - LIP + 0.12, 'z', { solid: false, mass: 0.01 })
    .bar(COLORS[5], [0, 0, z], [0, yTop + lift - axle, z], 0.032, { solid: false, mass: 0.008 })
    .ball(GOLD, [0, yTop + lift - axle, z], 0.054, { mass: 0.016, friction: 0.08 });
  rig.hinge(rig.frame, lever, [start, axle, 0], 'z', [-0.45, 1.45]);
  rig.trigger = lever;
  posts(rig, start, axle + 0.05, 0.76, base);

  const roller = rig.body('roller', [seat - 0.005, yTop + lift, z], { drag: [0.005, 0.02], bullet: true });
  roller.ball(COLORS[5], [0, 0, 0], r, { mass: 0.34, friction: 0.06, bounce: 0.08, cue: 'relay' });

  const shelf = (x0: number, y0: number, x1: number, y1: number, color: number) => {
    const dx = x1 - x0, dy = y1 - y0;
    rig.frame.box(color, [(x0 + x1) / 2, (y0 + y1) / 2, z], [Math.hypot(dx, dy), 0.04, innerZ * 2], {
      turn: [0, 0, Math.atan2(dy, dx)], friction: 0.04, bounce: 0.04, cue: 'domino',
    });
  };
  // Tier 1 (left -> right): slope ~13%, right opening 0.38m wide, drop 0.34m to tier 2.
  const t1End = xR - 0.38;
  shelf(crest, yTop, t1End, lip + 1.02, COLORS[1]);
  // Right turn-around wall with chime note 0 (C).
  rig.frame.box(COLORS[0], [xR + 0.04, lip + 0.92, z], [0.06, 0.64, innerZ * 2], { friction: 0.03, bounce: 0.15, cue: 'note', note: 0 });
  // Tier 2 (right -> left): slope ~13%, left opening 0.38m wide, drop 0.34m to tier 3.
  const t2End = xL + 0.38;
  shelf(xR + 0.02, lip + 0.66, t2End, lip + 0.38, COLORS[3]);
  // Left turn-around wall with chime note 2 (E).
  rig.frame.box(COLORS[2], [xL - 0.04, lip + 0.3, z], [0.06, 0.64, innerZ * 2], { friction: 0.03, bounce: 0.15, cue: 'note', note: 2 });
  // Tier 3 (left -> right): leads smoothly into the drop shaft above the gate arm.
  shelf(xL - 0.02, lip + 0.02, end - 0.19, lip - 0.22, COLORS[4]);

  // Clear front & back glass enclosure for the whole zig-zag tower.
  for (const s of [-1, 1]) {
    rig.frame.box(WATER, [(xL + xR) / 2, (lip - 0.24 + yTop + 0.28) / 2, z + s * (innerZ + wall / 2)],
      [xR - xL + 0.24, yTop + 0.52 - lip, wall], { glass: true, friction: 0.02 });
  }
  posts(rig, xL + 0.1, lip - 0.18, z + 0.22, floor(xL + 0.1));
  posts(rig, xR - 0.1, lip - 0.22, z + 0.22, floor(xR - 0.1));

  // Crossing balance arm + vertically guided sliding gate (frame-guided on Y so high-speed marble impacts never bounce back).
  const pin = 0.68;
  const arm = rig.body('arm', [end, py, pin], { drag: [0, 1.5] });
  for (let i = 0; i < 6; i++) {
    arm.rod(i % 2 ? CREAM : COLORS[5], [0, 0, -1.05 + i * 0.2], 0.045, 0.2, 'z', { mass: 0.008, solid: false });
  }
  arm.rod(GOLD, [0, 0, 0], 0.1, 0.16, 'x', { solid: false, mass: 0.004 })
    .rod(GOLD, [0, 0, -pin], 0.044, 0.14, 'x', { mass: 0.008, friction: 0.02 })
    .box(GOLD, [0, 0, 0.42], [0.09, 0.06, 0.84], { mass: 0.012, friction: 0.1, cue: 'weight' });
  rig.hinge(rig.frame, arm, [end, py, pin], 'x', [0, 1.05]);
  posts(rig, end, py, pin, floor(end));

  const gateY = floor(end) + 0.2;
  const flangeY = py - gateY + 0.068;
  const board = rig.body('board', [end, gateY, 0], { drag: [0.4, 0] });
  board.box(CREAM, [0, 0, 0], [0.07, 0.36, 0.76], { mass: 0.014, cue: 'gate', friction: 0.04 })
    .box(GOLD, [0, flangeY, 0.18], [0.14, 0.045, 0.48], { mass: 0.004, friction: 0.02 })
    .box(GOLD, [0, (0.18 + flangeY) / 2, 0.36], [0.06, flangeY - 0.14, 0.06], { solid: false });
  for (const dz of [-0.25, 0, 0.25]) board.box(COLORS[5], [0, 0, dz], [0.076, 0.362, 0.1], { solid: false });
  rig.slide(rig.frame, board, [0, 1, 0], [-0.002, 0.72]);
  for (const side of [-1, 1]) {
    rig.frame.box(INK, [end, floor(end) + 0.42, side * 0.46], [0.12, 0.92, 0.07], { solid: false });
  }

  // Drop shaft guiding the roller onto the arm cup + note 4 (G) chime strike on entry.
  const bore = 0.16, low = py - 0.66, shaftTop = lip + 0.12;
  const pane = (dx: number, dz: number, bottom: number, top: number, w: number, d: number, note?: number) =>
    rig.frame.box(note !== undefined ? COLORS[4] : WATER, [end + dx, (bottom + top) / 2, z + dz], [w, top - bottom, d],
      { friction: 0.03, glass: note === undefined, cue: note !== undefined ? 'note' : undefined, note });
  pane(-bore - wall / 2, 0, low, lip - 0.25, wall, 2 * bore);
  pane(bore + wall / 2, 0, low, shaftTop, wall, 2 * bore + 0.06, 4);
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
    pane(dx * 0.11, dz * (bore + wall / 2), low, shaftTop - 0.05, 0.085, wall);
  }
}

/**
 * 4. かざぐるま びっくりばこ (jackbox):
 * Marble spins a 4-blade overhead paddle wheel -> meshing twin gears turn ->
 * cam pin knocks a vertical strut latch off a gift box lid ->
 * preloaded spring blasts the lid open and bounces a smiling star mascot!
 */
export function jackInTheBox({ rig, length, floor }: Ramp, startHint?: number) {
  const start = Math.max(0.48, Math.min(length - 2.15, startHint ?? 0.56));
  const z = 0.88;
  const base = floor(start);
  const R = 0.32;
  const teeth = 12;
  const hub0 = base + 0.96;
  const half = 1.52;

  // Gear 0 + trigger bar (long lever arm = 0.615m like gearGate so even slow marbles spin it effortlessly)
  // + 4-blade colourful pinwheel beside the lane + top-heavy drive weight.
  const phase0 = Math.PI / teeth;
  const phase1 = Math.PI;
  const paddle = rig.body('paddle', [start, hub0, 0], { drag: [0, 0.35], turn: [0, 0, -half] });
  toothedWheel(paddle, COLORS[6], R, teeth, phase0 + half, z, 0.045);

  const reach = hub0 - (base + BAR);
  const at0 = (a: number, rad: number): [number, number] => [rad * Math.cos(a + half), rad * Math.sin(a + half)];
  const [tbx, tby] = at0(-Math.PI / 2, reach);
  paddle.rod(COLORS[0], [tbx, tby, 0.14], 0.044, 0.96, 'z', { mass: 0.005, friction: 0.06, cue: 'windmill' })
    .bar(COLORS[0], [tbx, tby, LIP], [0, 0, LIP], 0.032, { solid: false, mass: 0.003 });
  // Visible 4-blade pinwheel spins beside the lane (solid: false so it never catches trailing marbles).
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i * TAU) / 4;
    const [fx, fy] = at0(a, 0.25);
    paddle.box(COLORS[(i * 2) % 7], [fx, fy, LIP + 0.06], [0.44, 0.065, 0.035], {
      turn: [0, 0, a + half], solid: false,
    });
  }
  // Top-heavy weight just behind top-dead-centre drives the twin gears cleanly even from a slow marble.
  const [wx, wy] = at0(Math.PI / 2 - 0.075, 0.33);
  paddle.rod(INK, [0, 0, (LIP + z) / 2], 0.045, z - LIP, 'z', { solid: false })
    .rod(INK, [wx, wy, z - 0.11], 0.115, 0.1, 'z', { solid: false, mass: 0.2 })
    .rod(GOLD, [wx, wy, z - 0.11], 0.068, 0.11, 'z', { solid: false });
  rig.hinge(rig.frame, paddle, [start, hub0, z], 'z', [-half, half]);
  rig.trigger = paddle;
  posts(rig, start, hub0, z + 0.16, base);

  // Meshing gear 1 with lower cam striker pin sweeping left (-X) at 6 o'clock as gear1 turns CW.
  const g1x = start + 2 * R;
  const gear1 = rig.body('gear1', [g1x, hub0, 0], { drag: [0, 0.3] });
  toothedWheel(gear1, COLORS[2], R, teeth, phase1, z, 0.045);
  const camR = 0.36;
  const camA = -0.25; // Starts near 3 o'clock; CW sweep swings left across 6 o'clock into the latch paddle.
  gear1.bar(RED, [0, 0, z + 0.1], [camR * Math.cos(camA), camR * Math.sin(camA), z + 0.1], 0.032, { solid: false, mass: 0.006 })
    .ball(RED, [camR * Math.cos(camA), camR * Math.sin(camA), z + 0.1], 0.068, { mass: 0.025, friction: 0.02, cue: 'latch' });
  rig.hinge(rig.frame, gear1, [g1x, hub0, z], 'z');
  posts(rig, g1x, hub0, z + 0.16, floor(g1x));

  // Gift box frame standing next to gear1 (anchored relative to hub0 so any slope keeps latch alignment identical).
  const boxX = g1x + 0.74;
  const boxW = 0.56, boxH = 0.54, boxD = 0.52;
  const boxLow = hub0 - 0.92;
  const wallT = 0.045;
  const boxZ = z + 0.06;
  rig.frame.box(RED, [boxX, boxLow + wallT / 2, boxZ], [boxW, wallT, boxD], { friction: 0.3 })
    .box(RED, [boxX - boxW / 2 + wallT / 2, boxLow + boxH / 2, boxZ], [wallT, boxH, boxD], { friction: 0.1 })
    .box(RED, [boxX + boxW / 2 - wallT / 2, boxLow + boxH / 2, boxZ], [wallT, boxH, boxD], { friction: 0.1 })
    .box(RED, [boxX, boxLow + boxH / 2, boxZ - boxD / 2 + wallT / 2], [boxW, boxH, wallT], { friction: 0.1 })
    .box(RED, [boxX, boxLow + boxH / 2, boxZ + boxD / 2 - wallT / 2], [boxW, boxH, wallT], { friction: 0.1 })
    .box(GOLD, [boxX, boxLow + boxH / 2, boxZ - boxD / 2 - 0.005], [0.1, boxH + 0.01, 0.02], { solid: false })
    .box(GOLD, [boxX, boxLow + boxH / 2, boxZ + boxD / 2 + 0.005], [0.1, boxH + 0.01, 0.02], { solid: false });
  posts(rig, boxX, boxLow, boxZ + 0.18, floor(boxX));

  // Spring-loaded bouncing star mascot inside the box (light mass + snappy spring -> big joyful bounce!).
  const popup = rig.body('popup', [boxX, boxLow + 0.25, boxZ], { drag: [0.04, 0] });
  popup.rod(CREAM, [0, -0.08, 0], 0.06, 0.26, 'y', { solid: false, mass: 0.005 })
    .ball(GOLD, [0, 0.14, 0], 0.16, { mass: 0.028, friction: 0.05, bounce: 0.2, cue: 'pop' })
    .box(COLORS[4], [0, 0.3, 0], [0.16, 0.12, 0.07], { solid: false, turn: [0, 0, 0.2] })
    .ball(INK, [-0.055, 0.17, -0.14], 0.025, { solid: false })
    .ball(INK, [0.055, 0.17, -0.14], 0.025, { solid: false })
    .ball(INK, [-0.055, 0.17, 0.14], 0.025, { solid: false })
    .ball(INK, [0.055, 0.17, 0.14], 0.025, { solid: false });
  rig.slide(rig.frame, popup, [0, 1, 0], [-0.002, 0.64], [0.56, 15.0, 0.08]);

  // Hinged gift box lid held shut by a vertical strut latch.
  const lidY = boxLow + boxH + 0.025;
  const lidPivotX = boxX + boxW / 2;
  const lid = rig.body('lid', [lidPivotX, lidY, boxZ], { drag: [0, 0.22] });
  lid.box(COLORS[2], [-boxW / 2, 0, 0], [boxW + 0.04, 0.05, boxD + 0.04], { mass: 0.014, friction: 0.012, cue: 'pop' })
    .box(RED, [-boxW / 2, 0.03, 0], [0.12, 0.025, boxD + 0.05], { solid: false })
    .rod(INK, [0, 0, 0], 0.035, boxD + 0.08, 'z', { solid: false });
  rig.hinge(rig.frame, lid, [lidPivotX, lidY, boxZ], 'z', [-2.25, 0.02]);

  // Vertical strut latch sitting on the left edge of the lid: gear1's lower cam sweeps left (-X)
  // and swings the entire latch & paddle cleanly left (-Z CW) away from the opening lid!
  const strutX = boxX - boxW / 2 + 0.08;
  const strutPivotY = lidY + 0.48;
  const targetX = g1x + 0.08;
  const targetY = hub0 - 0.35;
  const latch = rig.body('latch', [strutX, strutPivotY, boxZ], { drag: [0, 0.9] });
  latch.box(GOLD, [0, -0.225, 0], [0.064, 0.44, 0.14], { mass: 0.01, friction: 0.012, cue: 'latch' })
    .bar(GOLD, [0, -0.2, 0], [targetX - strutX, targetY - strutPivotY, z + 0.1 - boxZ], 0.028, { solid: false, mass: 0.003 })
    .box(RED, [targetX - strutX, targetY - strutPivotY, z + 0.1 - boxZ], [0.075, 0.24, 0.12], { mass: 0.008, friction: 0.02, cue: 'latch' });
  rig.hinge(rig.frame, latch, [strutX, strutPivotY, boxZ], 'z', [-1.45, 0.02]);
  posts(rig, strutX, strutPivotY + 0.04, boxZ + 0.22, floor(strutX));
}
