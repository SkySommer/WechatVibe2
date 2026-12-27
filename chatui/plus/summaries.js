// Member stage summaries: reusable layer-2 input for deep analysis. Per member,
// per window — content plus the sample indices that evidence it, so layer 3 can
// trace every claim back to concrete messages.
import {memberKey, clean, sample, stats} from "./roles.js";
import {stripMentions} from "./mentions.js";

const instruction = `按成员给出的统计与编号样本，为每人写一段不超过120字的简体中文阶段性摘要：主要讨论内容、表达与情绪特点、与其他成员的互动。只基于材料，不虚构，不推断现实关系，材料不足就如实从简。返回 {"summaries":[{"index":0,"content":"摘要","evidence":[0,2]}]}。index 与输入顺序一致，evidence 是最能支撑该摘要的样本下标（从0开始，最多3个）。`;
export const revision = instruction;

export async function analyze(ctx) {
  const previous = new Map((ctx.prior?.summaries || []).map(s=>[s.id,s]));
  const people = (await stats(ctx)).filter(p => p.lines.length >= 5 && p.example);
  const result = [];
  const eligible = people.filter(p => {
    const old = previous.get(p.member.id);
    if (old && old.key === memberKey(p)) { result.push(old); return false; }
    return true;
  });
  for (let i=0;i<eligible.length;i+=5) {
    ctx.progress("成员阶段摘要 · "+(i+1)+" / "+eligible.length);
    const batch = eligible.slice(i,i+5);
    const samples = batch.map(p => sample(p.lines.filter(m => stripMentions(m.text || "").trim()),10));
    const response = await ctx.ask("member_summaries", instruction, batch.map((p,index)=>({
      index, ...p.info, 样本:samples[index].map(m=>stripMentions(m.text).slice(0,120))
    })));
    if (!Array.isArray(response?.summaries) || response.summaries.length !== batch.length ||
      response.summaries.some(s=>!clean(s?.content))) throw Error("成员摘要格式不完整，请重试");
    batch.forEach((p,index)=>{
      const s = response.summaries.find(x=>Number(x?.index)===index);
      const content = clean(s.content,160);
      const evidence = (Array.isArray(s.evidence)?s.evidence:[])
        .filter(n=>Number.isInteger(n)&&n>=0&&n<samples[index].length)
        .map(n=>samples[index][n].id);
      result.push({id:p.member.id,key:memberKey(p),content,evidence});
    });
    if (i+5<eligible.length) await ctx.checkpoint?.({summaries:result});
  }
  return {summaries:result};
}
