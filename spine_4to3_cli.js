#!/usr/bin/env node
// CLI Spine JSON converter (4.x <-> 3.8), logic ported from spine_4to3_converter.html
'use strict';
const fs = require('fs');
const path = require('path');

// ─── Converter core ───

function round(v) { return Math.round(v * 1000) / 1000; }

function normalizeBezier4(curveArr, startTime, endTime, startVal, endVal) {
  const dt = endTime - startTime;
  const dv = endVal - startVal;
  if (dt === 0) return null;
  const c1 = (curveArr[0] - startTime) / dt;
  const c2 = dv !== 0 ? (curveArr[1] - startVal) / dv : 0;
  const c3 = (curveArr[2] - startTime) / dt;
  const c4 = dv !== 0 ? (curveArr[3] - startVal) / dv : 1;
  return { c1: round(c1), c2: round(c2), c3: round(c3), c4: round(c4) };
}

function applyCurve38(kf, norm) {
  if (!norm) { delete kf.curve; return; }
  kf.curve = norm.c1;
  if (Math.abs(norm.c2) > 0.001) kf.c2 = norm.c2;
  kf.c3 = norm.c3;
  if (Math.abs(norm.c4 - 1) > 0.001) kf.c4 = norm.c4;
}

function hexToChannels(hex) {
  hex = hex.replace('#', '');
  if (hex.length === 6) hex += 'ff';
  return [
    parseInt(hex.substr(0, 2), 16) / 255,
    parseInt(hex.substr(2, 2), 16) / 255,
    parseInt(hex.substr(4, 2), 16) / 255,
    parseInt(hex.substr(6, 2), 16) / 255
  ];
}

function convertTimelineKeyframes(keyframes, type) {
  if (!Array.isArray(keyframes)) return;
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i];
    if (type === 'rotate' && kf.value !== undefined) { kf.angle = kf.value; delete kf.value; }
    if (!kf.curve || typeof kf.curve === 'string') continue;
    if (!Array.isArray(kf.curve)) continue;
    const next = keyframes[i + 1];
    if (!next) { delete kf.curve; continue; }
    const t0 = kf.time || 0;
    const t1 = next.time || 0;
    const c = kf.curve;

    if (type === 'rotate') {
      const v0 = kf.angle || 0;
      const v1 = (next.value !== undefined ? next.value : next.angle) || 0;
      applyCurve38(kf, normalizeBezier4(c.slice(0, 4), t0, t1, v0, v1));
    } else if (type === 'translate' || type === 'shear') {
      const v0 = kf.x || 0, v1 = next.x || 0;
      applyCurve38(kf, normalizeBezier4(c.slice(0, 4), t0, t1, v0, v1));
    } else if (type === 'scale') {
      const v0 = kf.x !== undefined ? kf.x : 1, v1 = next.x !== undefined ? next.x : 1;
      applyCurve38(kf, normalizeBezier4(c.slice(0, 4), t0, t1, v0, v1));
    } else if (type === 'twoColor' || type === 'rgba2') {
      const norm = { c1: round((c[0] - t0) / (t1 - t0)), c3: round((c[2] - t0) / (t1 - t0)) };
      const startLight = hexToChannels(kf.light || 'ffffffff');
      const endLight = hexToChannels(next.light || 'ffffffff');
      const startDark = hexToChannels((kf.dark || '000000') + 'ff');
      const endDark = hexToChannels((next.dark || '000000') + 'ff');
      const allStart = [...startLight, ...startDark.slice(0, 3)];
      const allEnd = [...endLight, ...endDark.slice(0, 3)];
      let c2 = 0, c4 = 1, found = false;
      for (let ch = 0; ch < 7 && !found; ch++) {
        const dv = allEnd[ch] - allStart[ch];
        if (Math.abs(dv) > 0.001) { c2 = (c[ch * 4 + 1] - allStart[ch]) / dv; c4 = (c[ch * 4 + 3] - allStart[ch]) / dv; found = true; }
      }
      norm.c2 = round(c2); norm.c4 = round(c4);
      applyCurve38(kf, norm);
    } else if (type === 'color' || type === 'rgba') {
      const norm = { c1: round((c[0] - t0) / (t1 - t0)), c3: round((c[2] - t0) / (t1 - t0)) };
      const startC = hexToChannels(kf.color || 'ffffffff');
      const endC = hexToChannels(next.color || 'ffffffff');
      let c2 = 0, c4 = 1, found = false;
      for (let ch = 0; ch < 4 && !found; ch++) {
        const dv = endC[ch] - startC[ch];
        if (Math.abs(dv) > 0.001) { c2 = (c[ch * 4 + 1] - startC[ch]) / dv; c4 = (c[ch * 4 + 3] - startC[ch]) / dv; found = true; }
      }
      norm.c2 = round(c2); norm.c4 = round(c4);
      applyCurve38(kf, norm);
    } else {
      if (c.length >= 4) {
        const norm = { c1: round((c[0] - t0) / (t1 - t0)), c2: round(c[1]), c3: round((c[2] - t0) / (t1 - t0)), c4: round(c[3]) };
        applyCurve38(kf, norm);
      } else { delete kf.curve; }
    }
  }
}

function convert41to38(json, logFn) {
  const d = JSON.parse(JSON.stringify(json));

  if (d.skeleton) {
    if (d.skeleton.spine) { logFn('change', `Version: "${d.skeleton.spine}" -> "3.8.75"`); d.skeleton.spine = '3.8.75'; }
    if (d.skeleton.referenceScale !== undefined) { delete d.skeleton.referenceScale; logFn('change', 'Removed skeleton.referenceScale'); }
  }

  if (d.bones) {
    for (const bone of d.bones) {
      if (bone.inherit !== undefined) { bone.transform = bone.inherit; delete bone.inherit; logFn('change', `Bone "${bone.name}": inherit -> transform`); }
      if (bone.icon !== undefined) delete bone.icon;
      if (bone.visible !== undefined) delete bone.visible;
    }
  }

  if (d.slots) {
    for (const slot of d.slots) {
      if (slot.visible !== undefined) delete slot.visible;
      if (slot.sequence !== undefined) { delete slot.sequence; logFn('warn', `Slot "${slot.name}": removed sequence`); }
    }
  }

  if (d.skins && Array.isArray(d.skins)) {
    for (const skin of d.skins) {
      if (skin.bones) delete skin.bones;
      if (skin.constraints) delete skin.constraints;
      if (skin.attachments) {
        for (const [, atts] of Object.entries(skin.attachments)) {
          for (const [, att] of Object.entries(atts)) { if (att.sequence !== undefined) delete att.sequence; }
        }
      }
    }
  }

  let curveCount = 0;
  if (d.animations) {
    for (const [animName, anim] of Object.entries(d.animations)) {
      if (anim.bones) {
        for (const [, timelines] of Object.entries(anim.bones)) {
          for (const [tlType, keyframes] of Object.entries(timelines)) {
            if (tlType === 'inherit' || tlType === 'alpha') { delete timelines[tlType]; continue; }
            if (Array.isArray(keyframes)) { const b = keyframes.filter(k => Array.isArray(k.curve)).length; convertTimelineKeyframes(keyframes, tlType); curveCount += b; }
          }
        }
      }
      if (anim.slots) {
        for (const [, timelines] of Object.entries(anim.slots)) {
          if (timelines.sequence) delete timelines.sequence;
          if (timelines.rgba2) { timelines.twoColor = timelines.rgba2; delete timelines.rgba2; }
          if (timelines.rgba) { timelines.color = timelines.rgba; delete timelines.rgba; }
          if (timelines.attachment) { for (const kf of timelines.attachment) { if (!('name' in kf)) kf.name = null; } }
          for (const [tlType, keyframes] of Object.entries(timelines)) {
            if (Array.isArray(keyframes)) { const b = keyframes.filter(k => Array.isArray(k.curve)).length; convertTimelineKeyframes(keyframes, tlType); curveCount += b; }
          }
        }
      }
      if (anim.attachments) {
        const deformOut = {};
        for (const [skinName, slots] of Object.entries(anim.attachments)) {
          deformOut[skinName] = {};
          for (const [slotName, atts] of Object.entries(slots)) {
            deformOut[skinName][slotName] = {};
            for (const [attName, attData] of Object.entries(atts)) {
              let keyframes;
              if (attData && attData.deform && Array.isArray(attData.deform)) keyframes = attData.deform;
              else if (Array.isArray(attData)) keyframes = attData;
              else { deformOut[skinName][slotName][attName] = attData; continue; }
              const b = keyframes.filter(k => Array.isArray(k.curve)).length;
              convertTimelineKeyframes(keyframes, 'deform'); curveCount += b;
              deformOut[skinName][slotName][attName] = keyframes;
            }
          }
        }
        anim.deform = deformOut; delete anim.attachments;
        logFn('change', `Animation "${animName}": attachments -> deform`);
      }
      if (anim.transform) {
        for (const [, keyframes] of Object.entries(anim.transform)) {
          if (!Array.isArray(keyframes)) continue;
          for (const kf of keyframes) {
            if (kf.mixRotate !== undefined) { kf.rotateMix = kf.mixRotate; delete kf.mixRotate; }
            if (kf.mixX !== undefined) { kf.translateMix = kf.mixX; delete kf.mixX; }
            if (kf.mixY !== undefined) { delete kf.mixY; }
            if (kf.mixScaleX !== undefined) { kf.scaleMix = kf.mixScaleX; delete kf.mixScaleX; }
            if (kf.mixScaleY !== undefined) { delete kf.mixScaleY; }
            if (kf.mixShearY !== undefined) { kf.shearMix = kf.mixShearY; delete kf.mixShearY; }
          }
          convertTimelineKeyframes(keyframes, 'transform');
        }
      }
      for (const section of ['ik', 'path']) {
        if (anim[section]) { for (const [, kf] of Object.entries(anim[section])) { if (Array.isArray(kf)) convertTimelineKeyframes(kf, section); } }
      }
      if (anim.physics) { delete anim.physics; logFn('warn', `Animation "${animName}": removed physics`); }
    }
  }
  if (curveCount > 0) logFn('change', `Curves: normalized ${curveCount} bezier`);

  if (d.physics) { delete d.physics; logFn('warn', 'Removed physics constraints'); }

  if (d.transform) {
    for (const tc of d.transform) {
      if (tc.mixRotate !== undefined) { tc.rotateMix = tc.mixRotate; delete tc.mixRotate; }
      if (tc.mixX !== undefined || tc.mixY !== undefined) { tc.translateMix = tc.mixX !== undefined ? tc.mixX : 1; delete tc.mixX; delete tc.mixY; }
      if (tc.mixScaleX !== undefined || tc.mixScaleY !== undefined) { tc.scaleMix = tc.mixScaleX !== undefined ? tc.mixScaleX : 1; delete tc.mixScaleX; delete tc.mixScaleY; }
      if (tc.mixShearY !== undefined) { tc.shearMix = tc.mixShearY; delete tc.mixShearY; }
    }
    logFn('change', `Transform constraints: renamed mix fields (${d.transform.length} items)`);
  }

  if (d.path) {
    for (const pc of d.path) {
      if (pc.mixX !== undefined || pc.mixY !== undefined) { pc.mix = pc.mixX !== undefined ? pc.mixX : 1; delete pc.mixX; delete pc.mixY; }
    }
  }

  return d;
}

function denormalizeBezier4(c1, c2, c3, c4, startTime, endTime, startVal, endVal) {
  const dt = endTime - startTime;
  const dv = endVal - startVal;
  return [round(startTime + c1 * dt), round(startVal + c2 * dv), round(startTime + c3 * dt), round(startVal + c4 * dv)];
}

function reverseTimelineKeyframes(keyframes, type) {
  if (!Array.isArray(keyframes)) return;
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i];
    if (type === 'rotate' && kf.angle !== undefined) { kf.value = kf.angle; delete kf.angle; }
    if (type === 'attachment' && kf.name === null) delete kf.name;
    if (kf.curve === undefined || typeof kf.curve === 'string') continue;
    if (typeof kf.curve !== 'number') continue;
    const next = keyframes[i + 1];
    if (!next) { delete kf.curve; delete kf.c2; delete kf.c3; delete kf.c4; continue; }
    const t0 = kf.time || 0, t1 = next.time || 0;
    const c1 = kf.curve;
    const c2 = kf.c2 !== undefined ? kf.c2 : 0;
    const c3 = kf.c3 !== undefined ? kf.c3 : 1;
    const c4 = kf.c4 !== undefined ? kf.c4 : 1;
    delete kf.c2; delete kf.c3; delete kf.c4;

    if (type === 'rotate') {
      const v0 = kf.value || 0, v1 = (next.value !== undefined ? next.value : next.angle) || 0;
      kf.curve = denormalizeBezier4(c1, c2, c3, c4, t0, t1, v0, v1);
    } else if (type === 'translate' || type === 'shear') {
      const v0x = kf.x || 0, v1x = next.x || 0, v0y = kf.y || 0, v1y = next.y || 0;
      kf.curve = [...denormalizeBezier4(c1, c2, c3, c4, t0, t1, v0x, v1x), ...denormalizeBezier4(c1, c2, c3, c4, t0, t1, v0y, v1y)];
    } else if (type === 'scale') {
      const v0x = kf.x !== undefined ? kf.x : 1, v1x = next.x !== undefined ? next.x : 1;
      const v0y = kf.y !== undefined ? kf.y : 1, v1y = next.y !== undefined ? next.y : 1;
      kf.curve = [...denormalizeBezier4(c1, c2, c3, c4, t0, t1, v0x, v1x), ...denormalizeBezier4(c1, c2, c3, c4, t0, t1, v0y, v1y)];
    } else if (type === 'rgba') {
      const b = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1); kf.curve = [...b, ...b, ...b, ...b];
    } else if (type === 'rgba2') {
      const b = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1); kf.curve = [...b, ...b, ...b, ...b, ...b, ...b, ...b];
    } else if (type === 'rgb') {
      const b = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1); kf.curve = [...b, ...b, ...b];
    } else if (type === 'ikConstraint' || type === 'ik') {
      const b = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1); kf.curve = [...b, ...b];
    } else if (type === 'transformConstraint' || type === 'transform') {
      const b = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1); kf.curve = [...b, ...b, ...b, ...b, ...b, ...b];
    } else if (type === 'path') {
      const b = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1); kf.curve = [...b, ...b, ...b];
    } else {
      kf.curve = denormalizeBezier4(c1, c2, c3, c4, t0, t1, 0, 1);
    }
  }
}

function convert38to41(json, logFn) {
  const d = JSON.parse(JSON.stringify(json));

  if (d.skeleton) {
    if (d.skeleton.spine) { logFn('change', `Version: "${d.skeleton.spine}" -> "4.1.24"`); d.skeleton.spine = '4.1.24'; }
  }

  let curveCount = 0;
  if (d.animations) {
    for (const [animName, anim] of Object.entries(d.animations)) {
      if (anim.bones) {
        for (const [, timelines] of Object.entries(anim.bones)) {
          for (const [tlType, keyframes] of Object.entries(timelines)) {
            if (Array.isArray(keyframes)) { const b = keyframes.filter(k => typeof k.curve === 'number').length; reverseTimelineKeyframes(keyframes, tlType); curveCount += b; }
          }
        }
      }
      if (anim.slots) {
        for (const [, timelines] of Object.entries(anim.slots)) {
          if (timelines.twoColor) { timelines.rgba2 = timelines.twoColor; delete timelines.twoColor; }
          if (timelines.color) { timelines.rgba = timelines.color; delete timelines.color; }
          for (const [tlType, keyframes] of Object.entries(timelines)) { if (Array.isArray(keyframes)) reverseTimelineKeyframes(keyframes, tlType); }
        }
      }
      if (anim.deform) {
        const attOut = {};
        for (const [skinName, slots] of Object.entries(anim.deform)) {
          attOut[skinName] = {};
          for (const [slotName, atts] of Object.entries(slots)) {
            attOut[skinName][slotName] = {};
            for (const [attName, keyframes] of Object.entries(atts)) {
              if (Array.isArray(keyframes)) { reverseTimelineKeyframes(keyframes, 'deform'); attOut[skinName][slotName][attName] = { deform: keyframes }; }
              else attOut[skinName][slotName][attName] = keyframes;
            }
          }
        }
        anim.attachments = attOut; delete anim.deform;
        logFn('change', `Animation "${animName}": deform -> attachments`);
      }
      if (anim.transform) {
        for (const [, keyframes] of Object.entries(anim.transform)) {
          if (!Array.isArray(keyframes)) continue;
          for (const kf of keyframes) {
            if (kf.rotateMix !== undefined) { kf.mixRotate = kf.rotateMix; delete kf.rotateMix; }
            if (kf.translateMix !== undefined) { kf.mixX = kf.translateMix; delete kf.translateMix; }
            if (kf.scaleMix !== undefined) { kf.mixScaleX = kf.scaleMix; delete kf.scaleMix; }
            if (kf.shearMix !== undefined) { kf.mixShearY = kf.shearMix; delete kf.shearMix; }
          }
          reverseTimelineKeyframes(keyframes, 'transformConstraint');
        }
      }
      if (anim.ik) {
        for (const [, keyframes] of Object.entries(anim.ik)) {
          if (Array.isArray(keyframes)) reverseTimelineKeyframes(keyframes, 'ikConstraint');
        }
      }
      if (anim.path) {
        for (const [, keyframes] of Object.entries(anim.path)) {
          if (Array.isArray(keyframes)) reverseTimelineKeyframes(keyframes, 'path');
        }
      }
    }
  }
  if (curveCount > 0) logFn('change', `Curves: denormalized ${curveCount} bezier`);

  if (d.transform) {
    for (const tc of d.transform) {
      if (tc.rotateMix !== undefined) { tc.mixRotate = tc.rotateMix; delete tc.rotateMix; }
      if (tc.translateMix !== undefined) { tc.mixX = tc.translateMix; delete tc.translateMix; }
      if (tc.scaleMix !== undefined) { tc.mixScaleX = tc.scaleMix; delete tc.scaleMix; }
      if (tc.shearMix !== undefined) { tc.mixShearY = tc.shearMix; delete tc.shearMix; }
    }
    logFn('change', `Transform constraints: renamed mix fields (${d.transform.length} items)`);
  }

  return d;
}

// ─── CLI ───

function getOutputName(originalPath) {
  return originalPath;
}

function backupFile(filePath) {
  const dir = path.dirname(filePath);
  const name = path.basename(filePath);
  const backupDir = path.join(dir, '_backup');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir);

  let target = path.join(backupDir, name);
  if (fs.existsSync(target)) {
    const base = name.replace(/\.json$/i, '');
    let n = 2;
    while (fs.existsSync(path.join(backupDir, `${base}_${n}.json`))) n++;
    target = path.join(backupDir, `${base}_${n}.json`);
  }
  fs.copyFileSync(filePath, target);
  return target;
}

function convertOneFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const json = JSON.parse(raw);
  if (!json.skeleton) throw new Error('Not a Spine JSON — no skeleton field');

  const bak = backupFile(filePath);
  console.log(`  ~ Backup: ${path.relative(path.dirname(filePath), bak)}`);

  const ver = json.skeleton.spine || 'unknown';
  const prefixes = { info: '  ·', change: '  +', warn: '  !', error: '  x' };
  const log = [];
  const logFn = (type, msg) => log.push({ type, msg });

  logFn('info', `Version: ${ver}`);

  let direction, result;
  if (ver.startsWith('4.')) {
    direction = '41to38';
    result = convert41to38(json, logFn);
  } else if (ver.startsWith('3.')) {
    direction = '38to41';
    result = convert38to41(json, logFn);
  } else {
    throw new Error(`Unknown skeleton.spine version: "${ver}" (expected 3.x or 4.x)`);
  }

  const outPath = getOutputName(filePath);
  fs.writeFileSync(outPath, JSON.stringify(result));

  for (const e of log) console.log(`${prefixes[e.type] || ' '} ${e.msg}`);
  console.log(`  -> ${path.basename(outPath)}`);
  return { changes: log.filter(e => e.type === 'change').length, warnings: log.filter(e => e.type === 'warn').length };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('Usage: node spine_4to3_cli.js file1.json [file2.json ...]');
    process.exit(1);
  }

  let ok = 0, failed = 0;
  for (const filePath of args) {
    console.log(`\n=== ${path.basename(filePath)} ===`);
    try {
      convertOneFile(filePath);
      ok++;
    } catch (err) {
      console.log(`  x Error: ${err.message}`);
      failed++;
    }
  }

  console.log(`\nDone: ${ok} ok, ${failed} errors`);
}

main();
