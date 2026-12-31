// Print-only visual language. No dependencies, assets, network or analysis calls.
// A background alone is not a reliable identity: use the explicit group name
// or the known culture document title already loaded in the current group.
export function reportTheme(source) {
  const name = String(source.groupName || "").trim();
  const title = String(source.backgroundTitle || "").replace(/^\s*#+\s*/, "").replace(/^\*\*|\*\*$/g, "").trim();
  return source.hasBackground && (name === "唐人街" || title === "唐人街：关于「唐」的定义与理解") ? "tang" : "standard";
}

const captions = {
  "消息总量":"累计废话产量", "活跃成员":"活跃唐人", "活跃天数":"有效交流天数",
  "日均":"日均废话产能", "月均":"月均废话产能", "最活跃时段":"群体昼夜活动规律",
  "话题占比与热点":"群体思维资源分配 · 唐人街大事记",
  "社交关系网络":"唐人社会关系研究", "趣味颁奖 · 经典语录":"杰出贡献表彰大会 · 语言艺术遗产",
  "趣味颁奖 · 经典语录 · 群聊锐评":"杰出贡献表彰大会 · 语言艺术遗产 · 社会观察",
  "统计奖项 · 依本地数据评定（全部）":"定量研究成果表彰", "动态奖项 · AI 依数据生成（全部）":"特别贡献观察奖项",
  "经典语录":"人类语言艺术遗产", "群聊锐评":"研究员非正式结论",
  "月度小结":"十二个月的非必要事件", "成员一句话年度总结":"个体年度观察摘要",
  "年度众生相":"年度集体行为艺术总论", "年度奖项":"年度杰出贡献表彰",
  "全体成员分析":"唐人个体行为观察",
};
export function displayCaption(label, themed) {
  return themed && captions[label] ? `${captions[label]}<small class="rp-original">${label}</small>` : label;
}

// Original geometric vector artwork. Each motif is distinct, but shares the
// same ink/contour weight and simple boulder, slope, and speech geometry.
const svg = (body, cls="rp-art") => `<svg class="${cls}" viewBox="0 0 160 96" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const rock = (x,y,r=15) => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--art-fill)" stroke="currentColor" stroke-width="2"/><path d="M${x-r*.35} ${y-r*.6}l${r*.5} ${r*.25} ${r*.2} ${r*.45}" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
const person = (x,y,flip=false) => `<g transform="translate(${x} ${y}) scale(${flip?-1:1} 1)" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="0" cy="-16" r="5" fill="var(--paper)"/><path d="M0-10l5 17-8 14m8-14 10 12M2-7l12 2 7-9M3-4l9 8 10-7"/></g>`;
const slope = `<path d="M9 86L72 23l79 63Z" fill="var(--art-fill)" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 86H153M84 44l37 41" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 4"/>`;
export function instituteMark() {
  return svg(`<g transform="translate(32 -1)"><circle cx="48" cy="48" r="45" fill="var(--paper)" stroke="currentColor" stroke-width="2"/><circle cx="48" cy="48" r="39" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 3"/><path d="M15 72l33-39 32 39Z" fill="var(--art-fill)" stroke="currentColor" stroke-width="2"/>${rock(55,30,10)}${person(34,47)}<path d="M16 18h14v9h-6l-4 4v-4h-4zM68 18h14v9h-4v4l-4-4h-6z" fill="var(--accent)" stroke="currentColor" stroke-width="1.5"/><path d="M27 79h42" stroke="currentColor" stroke-width="2"/></g>`,"rp-mark");
}
export function scene(kind) {
  if (kind === "push") return svg(`${slope}${rock(68,32)}${person(39,66)}<path d="M98 14l16 15m0-10v10h-10" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="132" cy="20" r="7" fill="var(--accent)"/>`);
  if (kind === "fall") return svg(`${slope}${rock(125,67)}${person(76,24,true)}<path d="M82 16q35 10 44 33m-12-6 12 6 2-12" stroke="currentColor" fill="none" stroke-width="2" stroke-dasharray="4 3"/><path d="M18 18h22v16H25l-8 7v-7h-5V18z" fill="var(--paper)" stroke="currentColor" stroke-width="2"/>`);
  if (kind === "discuss") return svg(`<path d="M7 82h147" stroke="currentColor" stroke-width="2"/>${rock(77,74,11)}${person(28,58)}${person(126,60,true)}<path d="M9 6h47v22H43l-8 9v-9H9zM104 12h48v22h-20l-8 9v-9h-20z" fill="var(--art-fill)" stroke="currentColor" stroke-width="2"/><path d="M19 17h27m67 6h27" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3"/>`);
  return svg(`${slope}${person(17,64)}${person(40,55)}${person(143,63,true)}<path d="M16 13h109m-9-8 9 8-9 8" stroke="currentColor" stroke-width="2" fill="none" stroke-dasharray="5 4"/>${rock(72,19,10)}`);
}
export function medal() {
  return svg(`<circle cx="80" cy="35" r="28" fill="var(--art-fill)" stroke="currentColor" stroke-width="2"/><path d="M63 61L54 88l26-10 26 10-9-27" fill="var(--accent)" stroke="currentColor" stroke-width="2"/>${rock(80,35,19)}<path d="M47 58q-18-18-11-40m77 40q18-18 11-40M38 30l12-3m-10 16 12-2m70-11-12-3m10 16-12-2" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>`,"rp-medal");
}

// All CSS remains local to the generated PDF HTML. No fixed heights, overflow
// hiding, clamping or viewport-dependent units; use a flow layout for print.
export const reportCss = `
@page {size: A4 landscape; margin: 11mm 12mm 13mm; @bottom-left {content:"WECHATVIBE / REPORT";font:8pt sans-serif;color:#555} @bottom-right {content:counter(page) " / " counter(pages);font:8pt sans-serif;color:#555}}
* {box-sizing:border-box;margin:0}
html {color-scheme:light}
body {--paper:#fff;--ink:#202522;--muted:#59615e;--accent:#2648a8;--line:#bfc9c4;--tint:#f0f3f0;--art-fill:#e0ebed;--gold:#8c611b;--gold-bg:#f8efda; background:var(--paper);color:var(--ink);font:10.5pt/1.55 "Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Noto Sans SC",sans-serif;overflow-wrap:anywhere;print-color-adjust:exact;-webkit-print-color-adjust:exact}
body.annual {--accent:#275346;--tint:#f5f2e9;--line:#c9cec4}
body.tang {--accent:#3448b7;--tint:#f5f2e8;--art-fill:#efcd58;--line:#c9c5b8;--ink:#252522}
body.tang.annual {--accent:#244a3b;--tint:#f5f0e4;--art-fill:#e5c77b;--line:#c7c2b5;--gold:#795116;--gold-bg:#fbf0cf}
header {border-top:2.5mm solid var(--accent);border-bottom:.35mm solid var(--ink);padding:4mm 0 3mm;break-inside:auto}
.rp-masthead {display:flex;gap:6mm;align-items:flex-start;justify-content:space-between;break-inside:avoid}
.rp-masthead>div {min-width:0;flex:1}
.rp-kicker {font-size:9pt;letter-spacing:.13em;font-weight:700;color:var(--accent);margin-bottom:2mm}
header h1 {font:700 25pt/1.16 "Noto Serif CJK SC","Songti SC","SimSun",serif;overflow-wrap:anywhere;margin-bottom:2mm}
.rp-range {font-size:10pt;color:var(--muted);display:block}
.rp-brand-note {display:block;font-size:9pt;color:var(--muted);margin-top:1mm}
.rp-mark {width:38mm;height:auto;flex:0 0 38mm;color:var(--accent)}
.rp-art {width:33mm;height:auto;color:var(--accent);display:block;flex:0 0 auto;align-self:center}
.rp-medal {width:38mm;height:auto;color:var(--gold);display:block}
.rp-tiles {display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:3mm;margin-top:4mm;break-inside:avoid}
.rp-tile {border-left:.6mm solid var(--accent);padding:1.5mm 2mm 1.5mm 3mm;background:var(--tint);min-width:0;break-inside:avoid}
.rp-tile strong {display:block;font-size:17pt;line-height:1.2;font-weight:750;letter-spacing:-.035em;font-variant-numeric:tabular-nums}
.rp-tile span {font-size:9pt;color:var(--muted);line-height:1.35;display:block;margin-top:1mm}
.rp-tile:nth-child(1) {background:var(--accent);color:#fff}.rp-tile:nth-child(1) span,.rp-tile:nth-child(1) small {color:#fff}
.rp-original {display:block;font:400 8.5pt/1.35 "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;color:var(--muted);letter-spacing:0;margin-top:.65mm}
main {display:block;margin-top:4mm}
section.rp-panel {padding:3mm 0 4mm;border-top:.35mm solid var(--ink);margin-top:4mm;min-width:0;break-inside:auto}
.rp-section-head {display:flex;align-items:center;gap:3mm;margin-bottom:3mm;break-after:avoid;break-inside:avoid}
.rp-section-head h3 {flex:1;min-width:0;font:700 17pt/1.3 "Noto Serif CJK SC","Songti SC","SimSun",serif;letter-spacing:.01em;color:var(--ink)}
.rp-section-no {font:700 11pt/1.3 sans-serif;color:var(--accent);border-right:.4mm solid var(--accent);padding-right:2mm;align-self:stretch;display:flex;align-items:center;flex:0 0 auto}
.rp-section-head .rp-art {width:27mm}
h3,h4 {break-after:avoid;break-inside:avoid;page-break-after:avoid} h4 {font-size:13pt;line-height:1.28;color:var(--accent);margin:3mm 0 2mm}
p {orphans:2;widows:2;white-space:pre-wrap}
.rp-flex {display:flex;gap:7mm;align-items:center;break-inside:avoid}
.rp-col {flex:1;min-width:0}
.rp-ring {width:47mm;aspect-ratio:1;flex:0 0 47mm;display:grid;place-items:center;position:relative}
.rp-ring svg {width:100%;height:auto;display:block}
.rp-ring-center {position:absolute;inset:25%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-size:15pt;font-weight:700;line-height:1.2;color:var(--ink)}
.rp-ring-center small {font-size:8.5pt;color:var(--muted);font-weight:400}
.rp-row {display:flex;align-items:baseline;gap:2mm;padding:1mm 0;border-bottom:.2mm solid var(--line);break-inside:avoid}
.rp-dot {width:2.6mm;height:2.6mm;flex:0 0 auto;align-self:center}
.rp-row-name {flex:1;min-width:0;overflow-wrap:anywhere}
.rp-row-n {color:var(--muted);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;flex:0 0 auto}
.rp-event,.rp-month {border-left:.6mm solid var(--accent);padding:1mm 0 1mm 3mm;margin:2mm 0 0;break-inside:auto;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.rp-event strong,.rp-month strong {display:block;font-size:11.5pt;break-after:avoid;color:var(--accent)}
.rp-event p,.rp-month p {margin-top:.8mm;color:var(--ink)}
.rp-network-layout {display:flex;gap:5mm;align-items:flex-start;break-inside:avoid}
.rp-network-figure {flex:0 0 105mm;min-width:0}
.rp-net {width:100%;height:auto;display:block;break-inside:avoid}
.rp-net-legend {display:flex;flex-wrap:wrap;gap:1mm 3mm;font-size:8.5pt;color:var(--muted);margin-top:1mm}
.rp-net-legend span {min-width:0;overflow-wrap:anywhere}.rp-net-legend b {color:var(--accent);margin-right:1mm}
.rp-annual {border-top:1.1mm solid var(--gold);padding:4mm 0 1mm;break-inside:auto}
.rp-tang {border: .35mm solid var(--gold);border-left:2mm solid var(--gold);padding:4mm;background:var(--gold-bg);break-inside:auto;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.rp-tang-head {display:flex;align-items:center;gap:6mm;break-inside:avoid;margin-bottom:2mm}
.rp-tang-head>div {flex:1;min-width:0}.rp-tang-kicker {font-size:9pt;letter-spacing:.12em;font-weight:700;color:var(--gold);display:block}
.rp-tang-head h3 {font:700 23pt/1.2 "Noto Serif CJK SC","Songti SC","SimSun",serif;color:var(--gold);margin:1mm 0 2mm}
.rp-tang-head strong {font-size:20pt;display:block;line-height:1.2}
.rp-tang-head em {display:block;font-size:13pt;color:var(--gold);font-style:normal;font-weight:700;margin-top:1mm}
.rp-tang-reason {font-size:11pt;color:var(--ink)}
.rp-tang-compact {display:grid;grid-template-columns:minmax(0,1fr) 67mm;column-gap:4mm;align-items:start;break-inside:avoid}
.rp-tang-compact .rp-tang-head,.rp-tang-compact .rp-tang-reason {grid-column:1;min-width:0}
.rp-tang-compact .rp-tang-radar {grid-column:2;grid-row:1/3;margin:0;align-self:center}
.rp-tang-compact .rp-tang-radar svg {width:65mm}
.rp-tang-compact .rp-medal {width:29mm}
.rp-tang-compact .rp-tang-head h3 {font-size:20pt}
.rp-tang-radar {text-align:center;break-inside:avoid;margin:3mm 0 1mm}
.rp-tang-radar svg {width:79mm;max-width:100%;height:auto;display:inline-block}
.rp-tang-radar .tang-ring {fill:none;stroke:#ccb997;stroke-width:1}
.rp-tang-radar .tang-axis {stroke:#b8a586;stroke-width:1}
.rp-tang-radar .tang-poly {fill:rgb(201 162 39 / .28);stroke:#9c701c;stroke-width:2}
.rp-tang-radar .tang-dot {fill:#9c701c}
.rp-tang-radar .tang-dim {font-size:11px;fill:var(--ink)}
.rp-tang-miss {color:var(--muted)}
.rp-dimension-awards {margin:2mm 0 3mm;break-inside:auto}
.rp-dimension-keep {break-inside:avoid}
.rp-dimension-awards h4 {margin:1mm 0 .6mm;color:var(--gold)}
.rp-dimension-note {font-size:8.5pt;color:var(--muted);margin-bottom:1mm;break-after:avoid}
.rp-dimension-row {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2mm;margin-bottom:2mm;break-inside:avoid}
.rp-dimension-six {grid-template-columns:repeat(6,minmax(0,1fr))}
.rp-dimension-six .rp-dimension-card {padding:1.3mm 2mm}
.rp-dimension-six .rp-dimension-card strong {font-size:10.5pt}
.rp-dimension-six .rp-dimension-card>span {font-size:9pt}
.rp-dimension-six .rp-dimension-card b {font-size:16pt}
.rp-dimension-card {padding:2mm 3mm;border:.25mm solid var(--line);border-top:.65mm solid var(--gold);background:var(--gold-bg);min-width:0;break-inside:avoid;display:flex;flex-direction:column}
.rp-dimension-card>span {display:block;color:var(--gold);font-size:10pt;font-weight:700}
.rp-dimension-card strong {display:block;font-size:14pt;line-height:1.3;overflow-wrap:anywhere}
.rp-dimension-winner {display:block}
.rp-dimension-card b {margin-top:auto;display:block;color:var(--gold);font-size:19pt;line-height:1.3;font-variant-numeric:tabular-nums}
.rp-dimension-card small {font-size:9pt;color:var(--muted)}
.rp-annual-right {margin:3mm 0 0}
.rp-narrative,.rp-annual-awards {break-inside:auto}
.rp-award-grid,.rp-mgrid {display:block}
.rp-award,.rp-member {border-top:.25mm solid var(--line);border-left:.65mm solid var(--accent);padding:2.5mm 3.5mm;margin-bottom:2mm;background:var(--tint);min-width:0;break-inside:avoid;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.rp-award {border-left-color:var(--gold);background:var(--gold-bg)}
.rp-award strong {color:var(--gold);display:block;font-size:12pt;break-after:avoid}
.rp-award em {font-size:11pt;font-style:normal;font-weight:600;color:var(--ink)}
.rp-award p {margin-top:1mm}.rp-award .rp-basis {display:block;font-size:9pt;color:var(--muted);margin-top:1mm}
.rp-award .rp-quote {margin-top:1mm;border-bottom:none;background:var(--paper)}
.rp-card-row {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3mm;align-items:start;break-inside:avoid;margin-bottom:2mm}
.rp-card-row.rp-single {grid-template-columns:1fr}
.rp-card-row>.rp-award,.rp-card-row>.rp-member {margin-bottom:0}
.rp-card-row:first-child {break-before:avoid}
.rp-keep-start {break-inside:avoid}
.rp-member.rp-wide-card {display:block;width:100%;break-inside:avoid}
.rp-annual-awards h4+ .rp-card-row, h4+.rp-award-grid {break-before:avoid}
.rp-award.rp-long,.rp-member.rp-long {display:block;width:100%;break-inside:auto;page-break-inside:auto}
.rp-quote {border-left:.6mm solid var(--accent);padding:1.5mm 3mm;margin:1mm 0;background:var(--tint);break-inside:auto;overflow-wrap:anywhere;white-space:pre-wrap}
.rp-quote em {color:var(--accent);font-style:normal;display:inline-block;margin-right:2mm;font-weight:700;font-size:9pt;break-after:avoid}
.rp-quote span {color:var(--muted);font-size:9pt;display:inline-block;margin-left:2mm}
.rp-person {border-bottom:.2mm solid var(--line);padding:1.5mm 0;break-inside:auto}
.rp-person strong {display:block;color:var(--accent);break-after:avoid}
.rp-member {--member-accent:var(--accent);border-left-color:var(--member-accent);background:#f7f7f4}
.rp-member-head {display:flex;justify-content:space-between;gap:3mm;align-items:baseline;break-after:avoid}
.rp-member-head strong {flex:1;font-size:15pt;line-height:1.25;min-width:0;color:var(--member-accent)}
.rp-member-head span {font-size:9pt;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;flex:0 0 auto}
.rp-member em {display:block;font:700 13pt/1.35 "Noto Serif CJK SC","Songti SC","SimSun",serif;color:var(--ink);margin-top:1mm;break-after:avoid;white-space:pre-wrap}
.rp-tags {display:flex;flex-wrap:wrap;gap:1.4mm;margin:2mm 0;break-inside:avoid}
.rp-tags span {border:.25mm solid var(--line);color:var(--member-accent);padding:.25mm 1.5mm;font-size:9pt;max-width:100%;overflow-wrap:anywhere}
.rp-member-line {margin-top:1.2mm}.rp-member-annual {border-top:.2mm solid var(--line);padding-top:1mm;color:var(--gold)}
/* 头像：桌面导出先嵌入已验证缩略图；离线/失效时仅保留首字占位。
   圆形裁剪用 border-radius（版面约束禁止 overflow 裁切）。 */
.rp-member .rp-avatar {position:relative;width:11mm;height:11mm;border-radius:50%;flex:0 0 auto;align-self:center;
  background:var(--member-accent,var(--accent));display:grid;place-items:center}
.rp-member .rp-avatar::before {content:attr(data-initial);color:#fff;font-size:12pt;font-weight:700}
.rp-avatar:has(img)::before {visibility:hidden}
.rp-avatar img {position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%}
.rp-tang-head .rp-avatar {position:relative;width:18mm;height:18mm;border-radius:50%;flex:0 0 auto;align-self:center;
  background:var(--gold);display:grid;place-items:center;border:.6mm solid var(--paper);box-shadow:0 0 0 .3mm var(--gold)}
.rp-tang-head .rp-avatar::before {content:attr(data-initial);color:#fff;font-size:16pt;font-weight:700}
/* Each annual member uses the exact same labeled radar SVG and 0–100 scale
   as the award. Short identity summaries sit beside it; long copy flows. */
.rp-member-overview {display:grid;grid-template-columns:minmax(0,1fr) 63mm;gap:2mm;align-items:start;break-inside:avoid;margin:1.4mm 0}
.rp-member-overview-copy {min-width:0}
.rp-member-overview.rp-radar-only {grid-template-columns:1fr}
.rp-member-radar {margin:0;padding:1.2mm 0;background:var(--gold-bg);border:.2mm solid var(--line);min-width:0;justify-self:end;width:63mm;max-width:100%;break-inside:avoid}
.rp-radar-only .rp-member-radar {justify-self:center}
.rp-member-radar svg {width:61mm;max-width:100%;height:auto;display:block;margin:auto}
.rp-member-radar strong {display:block;font-size:9.5pt;color:var(--gold);line-height:1.15}
.rp-member-radar span {display:block;color:var(--muted);font-size:8pt;line-height:1.25}
.rp-member-radar-note {margin:1.2mm 0;color:var(--muted);font-size:9pt;break-inside:avoid}
.rp-member-comment {border-left:.5mm solid var(--member-accent);padding-left:2mm;color:var(--muted)}
.rp-article {margin-top:1mm}.rp-empty {color:var(--muted);font-style:italic}
.rp-all-members {padding-bottom:0 !important;margin-bottom:0}.rp-report-ending {break-inside:avoid;padding-bottom:0;margin-bottom:0}.rp-report-ending.rp-ending-long {break-inside:auto}.rp-report-ending>.rp-card-row:last-of-type {margin-bottom:0}
.rp-footer {border-top:.6mm solid var(--accent);margin-top:2mm;padding:1.5mm 0 0;display:flex;align-items:center;gap:3mm;break-before:auto;break-inside:avoid;font-size:9pt;color:var(--muted)}
.rp-footer .rp-art {width:23mm}.rp-footer-copy {flex:1;min-width:0}.rp-footer-copy span {display:block;margin:.5mm 0}.rp-motto {font:700 13pt/1.3 "Noto Serif CJK SC","Songti SC","SimSun",serif;color:var(--accent)}
@media print {section,main,header {break-inside:auto} h3,h4,.rp-section-head {break-after:avoid} .rp-row,.rp-tile,.rp-net,.rp-quote:not(.rp-long),.rp-award:not(.rp-long),.rp-member:not(.rp-long) {break-inside:avoid}}
`;
