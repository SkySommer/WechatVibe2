const {test}=require("node:test");
const assert=require("node:assert/strict");
test("成员编号严格按完整序号匹配，支持空格/全角，保留人数统计，未知不猜测",async()=>{
 const {renderMemberRefs,captureRefs,commonLegacyRefs}=await import("../chatui/plus/report-member-refs.js");
 const refs={"成员1":"a","成员10":"b"};
 assert.equal(renderMemberRefs("成员1、成员１０、成员 99；活跃成员10人",refs,id=>id==="a"?"甲":"乙"),"甲、乙、某位成员；活跃成员10人");
 assert.deepEqual(captureRefs(new Map(Object.entries(refs)),"成员10"),{"成员10":"b"});
 // First month deterministic; second month can begin with either old or new
 // numbering when resumed. The intersection must not invent an identity.
 assert.deepEqual(commonLegacyRefs([],["a","b"],"成员1与成员2"),{"成员1":"a","成员2":"b"});
 assert.deepEqual(commonLegacyRefs([["a","b"]],["b","a"],"成员1与成员2"),{});
});
