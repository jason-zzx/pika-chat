// Prints a compact table from a results-*.json file.
import { readFileSync } from "node:fs";

const rows = JSON.parse(readFileSync(process.argv[2]));
const head = ["turns", "msgs", "DOM", "heap", "switch(ms)", "sw LTmax", "sw TBT", "load settle", "load TBT", "scroll task", "scr p95/max", "jump max", "type p95/max", "stream busy%", "str style", "str LTmax"];
console.log(head.join(" | "));
for (const r of rows) {
  console.log([
    r.turns, r.messages, r.switch?.nodes ?? r.load?.nodes, r.switch?.heapMB ?? r.load?.heapMB,
    r.switch?.renderedMs, r.switch?.lt.max, r.switch?.lt.tbt,
    r.load?.settledMs, r.load?.lt.tbt,
    r.scroll?.task, r.scroll ? `${r.scroll.p95}/${r.scroll.max}` : "", r.jump?.max,
    r.type ? `${r.type.p95}/${r.type.max}` : "",
    r.stream?.busyPct, r.stream?.style, r.stream?.lt.max,
  ].join(" | "));
}
