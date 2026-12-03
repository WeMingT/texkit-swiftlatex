// Check native Jamo nodes only within tracingoutput shipout diagnostics.
export function checkJamoRun(log) {
  const nodes = [];
  let shipout = false, reading = false, started = false;
  const lines = log.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    if (reading) {
      let printed = line.length;
      while (printed === 79 && index + 1 < lines.length) {
        const continuation = lines[++index];
        line += continuation;
        printed = continuation.length;
      }
    }
    if (line.startsWith("Completed box being shipped out")) {
      shipout = reading = true;
      started = false;
    } else if (reading && /^\.*\\/.test(line)) {
      nodes.push(line);
      started = true;
    } else if (reading && (started || line.trim())) {
      reading = false;
    }
  }
  if (!shipout) return { ok: false, reason: "no-shipout" };
  const jamo = nodes.filter((line) => /[\u1112\u1161\u11ab]/u.test(line));
  if (jamo.length !== 1 || !jamo[0].includes("\u1112\u1161\u11ab")) {
    return { ok: false, reason: "split" };
  }
  if (!/^\.*\\TU\/NotoSansCJKKR(?:\(\d+\))?\/\S+ /.test(jamo[0])) {
    return { ok: false, reason: "wrong-font" };
  }
  return { ok: true, reason: "ok" };
}
