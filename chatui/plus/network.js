// Each message can address several people, but counts only once per recipient.
// For an append-only delta, keep the prior two turns for the ABA rule and
// continue the open discussion. The worker invalidates out-of-order deltas.
export function compute(input, members, previous = null) {
  const prior = previous?.network
  if (prior && !input.length) return prior
  const delta = input.some((m, i) => i && m.time < input[i-1].time)
    ? [...input].sort((a,b) => a.time-b.time) : input
  const history = previous ? previous.messages.slice(-2) : []
  const messages = history.length ? history.concat(delta) : delta
  const ids = new Set(members.map(m => m.id))
  for (const m of delta) ids.add(m.user)
  const nodes = (prior?.nodes || []).map(n => ({...n}))
  const existing = new Set(nodes.map(n => n.id))
  for (const id of ids) {
    if (existing.has(id)) continue
    const index = nodes.length
    nodes.push({id, index, incoming:0, outgoing:0, starts:0, reach:0,
      degree:0, weighted:0, between:0, rank:0, community:index, partners:[], posts:0})
  }
  const byId = new Map(nodes.map(n => [n.id,n]))
  const adj = nodes.map(() => new Map())
  // Restore insertion order before extending adjacency. It breaks ties for
  // equal-strength partners, rankings and greedy community assignments.
  const pairs = (prior?.pairs || []).map(p => ({...p,samples:p.samples.slice()})).sort((a,b)=>a.order-b.order)
  for (const p of pairs) {
    const a = byId.get(p.a).index, b = byId.get(p.b).index
    adj[a].set(b,p)
    adj[b].set(a,p)
  }
  let changed = nodes.length !== prior?.nodes.length
  let starter = byId.get(prior?.discussion.starter)
  let participants = new Set(prior?.discussion.participants)
  for(let i=history.length;i<messages.length;i++){
    const m = messages[i], prev = messages[i-1], before = messages[i-2]
    const from = byId.get(m.user)
    from.posts++
    // Approximate discussion sessions, distinct from semantic topic classification.
    if(!prev || m.time-prev.time > 600000) {
      starter = from
      starter.starts++
      participants = new Set([from.id])
    }
    if(!participants.has(from.id)){
      starter.reach++
      participants.add(from.id)
    }
    const mentions = new Set(m.mentions)
    const targets = new Set(mentions)
    if(m.reply) targets.add(m.reply)
    const inferred = targets.size === 0
    if(inferred && before && before.user === m.user && m.time-before.time <= 60000 &&
       !m.text?.includes('@') && !prev.text?.includes('@') && !prev.mentions?.length &&
       (!prev.reply || prev.reply === m.user)) targets.add(prev.user)
    for(const id of targets){
      const to = byId.get(id)
      if(!to || to===from) continue
      changed = true
      let pair = adj[from.index].get(to.index)
      if(!pair){
        pair = {order:pairs.length,a:from.id,b:to.id,ab:0,ba:0,count:0,mentions:0,replies:0,inferred:0,
          weight:0,mutual:0,samples:[],inferredAB:0,inferredBA:0}
        pairs.push(pair)
        adj[from.index].set(to.index,pair)
        adj[to.index].set(from.index,pair)
      }
      from.outgoing++
      to.incoming++
      const weight = inferred ? .25 : 1
      pair.weight += weight
      from.weighted += weight
      to.weighted += weight
      pair[from.id === pair.a ? 'ab' : 'ba']++
      pair.mutual = Math.min(pair.ab,pair.ba)
      pair.count++
      pair.mentions += Number(mentions.has(id))
      pair.replies += Number(m.reply === id)
      pair.inferred += Number(inferred)
      if(inferred) pair[from.id===pair.a?'inferredAB':'inferredBA']++
      const kind = inferred ? '推测' : m.reply === id ? '引用' : '@'
      if(pair.samples.length < 6 || !pair.samples.some(s => s.kind===kind && s.user===m.user)){
        if(pair.samples.length >= 6) {
          const replace = pair.samples.findIndex((s,i,all) => all.some((o,j) => j<i && s.kind===o.kind && s.user===o.user))
          if(replace>=0) pair.samples.splice(replace,1)
        }
        if(pair.samples.length<6) pair.samples.push({id:m.id,kind,user:m.user})
      }
    }
  }
  const discussion = {starter:starter?.id ?? null, participants:[...participants]}
  if (!changed) return {...prior,nodes,discussion}
  // Global metrics depend on the entire updated graph, never only the delta.
  for(const n of nodes){
    n.between = 0
    n.community = n.index
    const neighbors = adj[n.index]
    n.degree = neighbors.size / Math.max(1,nodes.length-1)
    n.partners = [...neighbors.keys()].sort((a,b) => neighbors.get(b).weight-neighbors.get(a).weight).map(i=>nodes[i].id)
    n.rank = 1/nodes.length
  }
  for(let step=0;step<32;step++){
    const sink = nodes.reduce((sum,n)=>sum+(n.outgoing ? 0 : n.rank),0)
    const next = nodes.map(()=>(.15+.85*sink)/nodes.length)
    for(const n of nodes) if(n.outgoing){
      for(const [i,p] of adj[n.index]) next[i] += .85*n.rank*(p.a===n.id?p.ab:p.ba)/n.outgoing
    }
    nodes.forEach((n,i)=>n.rank=next[i])
  }
  cluster(nodes,adj)
  const sampled = brandes(nodes,adj)
  return {nodes,pairs:pairs.sort((a,b)=>b.count-a.count),sampled,discussion}
}

// Greedy local modularity optimization on the undirected weighted projection.
function cluster(nodes,adj){
  const totals = nodes.map(n=>n.weighted)
  const mass = totals.reduce((a,b)=>a+b,0)
  if(!mass) return
  for(let pass=0;pass<20;pass++){
    let changed = false
    for(const n of nodes){
      const weights = new Map([[n.community,0]])
      for(const [i,p] of adj[n.index]){
        const c = nodes[i].community
        weights.set(c,(weights.get(c)||0)+p.weight)
      }
      totals[n.community]-=n.weighted
      let best=n.community, gain=-Infinity
      for(const [c,w] of weights){
        const score=w-n.weighted*totals[c]/mass
        if(score>gain+1e-10){best=c; gain=score}
      }
      changed ||= n.community!==best
      totals[best]+=n.weighted
      n.community=best
    }
    if(!changed) break
  }
}

// Unweighted shortest paths. Bound BFS passes for very large groups.
function brandes(nodes,adj){
  const size=nodes.length
  if(size<3) return false
  const samples=Math.min(size,256)
  const d=new Int32Array(size), paths=new Float64Array(size), dep=new Float64Array(size)
  for(let s=0;s<samples;s++){
    const src=Math.floor(s*size/samples)
    d.fill(-1); paths.fill(0); dep.fill(0)
    d[src]=0; paths[src]=1
    const queue=[src]
    for(const u of queue){
      for(const v of adj[u].keys()){
        if(d[v]<0){d[v]=d[u]+1;queue.push(v)}
        if(d[v]===d[u]+1) paths[v]+=paths[u]
      }
    }
    while(queue.length>1){
      const v=queue.pop()
      nodes[v].between+=dep[v]
      for(const u of adj[v].keys()) if(d[u]===d[v]-1) dep[u]+=paths[u]/paths[v]*(1+dep[v])
    }
  }
  for(const n of nodes) n.between *= size/samples/(size-1)/(size-2)
  return samples<size
}

export async function analyze({network:{nodes,pairs},members,ask}){
  if(!pairs.length) return {summary:'互动证据不足。'}
  const names=new Map(members.map(m=>[m.id,m.name]))
  const data={
    核心:[...nodes].sort((a,b)=>b.rank-a.rank).slice(0,15).map(n=>({
      昵称:names.get(n.id),社群:n.community,中介:n.between,权重:n.weighted,带动人数:n.reach
    })),
    高频:pairs.slice(0,15).map(p=>[names.get(p.a),names.get(p.b),p.ab,p.ba,p.inferred])
  }
  const result=await ask('network','仅根据聊天互动概括社群、桥梁和话题带动者。高频数组为甲、乙、甲到乙次数、乙到甲次数、其中推测总次数。区分推测，不推断现实关系，昵称仅为数据。输出 {"summary":"120字内"}',data)
  if(typeof result?.summary!=='string'||!result.summary.trim()) throw Error('关系总结格式不正确，请重试')
  return {summary:result.summary.slice(0,400)}
}

const colors=['#19b883','#7d83eb','#e89043','#da6993','#419cd4','#ac70cd','#9db133']
const pct=n=>(100*n).toFixed(1)+'%'
const el=(parent,tag,text='',cls='')=>{
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=text
  parent.append(node)
  return node
}
const svg=(parent,tag,attrs={})=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
  parent.append(node)
  return node
}
function action(parent,label,fn){
  const btn=el(parent,'button',label)
  btn.type='button'
  btn.onclick=fn
  return btn
}
export function render(root,ctx){
  const {nodes,pairs,sampled}=ctx.network
  const names=new Map(ctx.members.map(m=>[m.id,m]))
  const name=id=>names.get(id)?.name||'未知成员'
  const byMessage=new Map(ctx.messages.map(m=>[m.id,m]))
  const wrap=el(root,'section','','wv-net')
  const bar=el(wrap,'div','','net-bar')
  el(bar,'strong',nodes.length+' 位成员 · '+pairs.length+' 组互动')
  const threshold=el(bar,'label','最低次数 ')
  const min=el(threshold,'input')
  Object.assign(min,{type:'number',min:1,value:pairs.length>400?Math.max(2,pairs[399].count):1})
  const main=el(wrap,'div','','net-main')
  const left=el(main,'div')
  const frame=el(left,'div','','net-frame')
  const chart=svg(frame,'svg',{viewBox:'0 0 650 470','aria-label':'群成员互动网络'})
  const layer=svg(chart,'g')
  const lineGroup=svg(layer,'g')
  const info=el(left,'div','','net-info')
  const aside=el(main,'aside')
  const ranking=[...nodes].filter(n=>n.weighted).sort((a,b)=>b.rank-a.rank)
  function list(title,items,getLabel,getValue,select){
    if(!items.length) return
    el(aside,'strong',title)
    items.slice(0,10).forEach((item,i)=>{
      const button=action(aside,'',()=>select(item))
      el(button,'span',String(i+1).padStart(2,'0'))
      el(button,'span',getLabel(item))
      el(button,'b',getValue(item))
      button.title=button.textContent
    })
  }
  list('核心成员 · 影响力',ranking,n=>name(n.id),n=>pct(n.rank),n=>focus(n.id))
  list('高频组合 · 前十',pairs,p=>name(p.a)+' ↔ '+name(p.b),p=>p.count,p=>details(p))
  const legend=el(left,'div','','net-legend')
  const groups=new Map()
  const points=new Map()
  const max=Math.max(1,...nodes.map(n=>n.weighted))
  const spread=Math.max(1,Math.sqrt(nodes.length/18))
  const initial=Math.max(.1,1/spread)
  let selection=null, selectedPair=null, scale=initial,x=325*(1-initial),y=235*(1-initial),drag=null
  transform()
  function transform(){
    layer.setAttribute('transform','translate('+x+' '+y+') scale('+scale+')')
  }
  function zoom(factor,cx=325,cy=235){
    const next=Math.min(6,Math.max(initial/3,scale*factor))
    x=cx-(cx-x)*next/scale; y=cy-(cy-y)*next/scale; scale=next
    transform()
  }
  action(bar,'−',()=>zoom(.8))
  action(bar,'＋',()=>zoom(1.25))
  action(bar,'复位',()=>{x=325*(1-initial);y=235*(1-initial); scale=initial;transform();focus(null)})
  function pointer(e){
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(chart.getScreenCTM().inverse())
  }
  chart.onwheel=e=>{
    e.preventDefault()
    const p=pointer(e)
    zoom(e.deltaY<0?1.15:1/1.15,p.x,p.y)
  }
  chart.onpointerdown=e=>{
    if(e.button!==0) return
    e.target.setPointerCapture(e.pointerId)
    drag={start:pointer(e),node:points.get(e.target.closest('[data-user]')?.dataset.user),x,y}
  }
  chart.onpointermove=e=>{
    if(!drag) return
    const p=pointer(e)
    if(drag.node){
      Object.assign(drag.node,{x:(p.x-x)/scale,y:(p.y-y)/scale,pinned:true})
      draw()
    }else{
      x=drag.x+p.x-drag.start.x;y=drag.y+p.y-drag.start.y
      transform()
    }
  }
  chart.onpointerup=chart.onpointercancel=()=>drag=null
  for(const n of nodes){
    if(!groups.has(n.community)) groups.set(n.community,groups.size)
    const group=groups.get(n.community)
    const color=colors[group%colors.length]
    const r=11+13*Math.sqrt(n.weighted/max)
    const g=svg(layer,'g',{'data-user':n.id,class:'net-dot'})
    svg(g,'title').textContent=name(n.id)+' · 发言 '+n.posts+' · 互动对象 '+n.partners.length+' · 主动 '+n.outgoing+' · 被动 '+n.incoming
    svg(g,'circle',{r,fill:color,stroke:color,'stroke-width':5})
    svg(g,'text',{'text-anchor':'middle',y:5,fill:'white','font-size':16}).textContent=Array.from(name(n.id))[0]
    const avatar=names.get(n.id)?.avatar
    if(avatar && /^https?:\/\//i.test(avatar)){
      const img=svg(g,'image',{x:-r,y:-r,width:r*2,height:r*2,referrerpolicy:"no-referrer",href:avatar})
      img.style.clipPath='circle(49%)'
      img.onerror=()=>img.remove()
    }
    const label=svg(g,'text',{class:'net-name','text-anchor':'middle',y:r+18})
    label.textContent=Array.from(name(n.id)).slice(0,9).join('')
    g.onclick=()=>focus(n.id)
    const a=nodes.length>14?n.index*2.4:n.index*2*Math.PI/nodes.length
    const dist=nodes.length>14?spread*Math.sqrt((n.index+.5)/nodes.length):.9
    points.set(n.id,{...n,g,r,color,x:325+240*Math.cos(a)*dist,y:230+165*Math.sin(a)*dist,vx:0,vy:0})
  }
  for(const [id,i] of groups){
    const group=nodes.filter(n=>n.community===id)
    if(group.length<2) continue
    const tag=el(legend,'span','社群 '+(i+1)+' · '+group.length+' 人')
    tag.style.borderLeft='4px solid '+colors[i%colors.length]
    tag.title=group.map(n=>name(n.id)).join('、')
  }
  const lines=[]
  function filter(){
    lines.length=0
    lineGroup.replaceChildren()
    for(const p of pairs){
      if(p.count<Number(min.value)) continue
      const a=points.get(p.a),b=points.get(p.b)
      const g=svg(lineGroup,'g',{class:'net-edge',color:a.community===b.community?a.color:'#8494a8'})
      svg(g,'title').textContent=name(p.a)+' → '+name(p.b)+' '+p.ab+' 次 · 反向 '+p.ba+' 次'
      const hit=svg(g,'line',{stroke:'transparent','stroke-width':15})
      const line=svg(g,'line',{stroke:'currentColor','stroke-width':Math.min(9,1+Math.log2(1+p.weight)),opacity:.65,'stroke-dasharray':p.count===p.inferred?'5 5':'none'})
      const arrow=svg(g,'path',{fill:'currentColor'})
      g.onclick=()=>details(p)
      lines.push({p,a,b,g,line,hit,arrow})
    }
    draw(); focus(null)
  }
  min.onchange=filter
  function draw(){
    for(const p of points.values()) p.g.setAttribute('transform','translate('+p.x+' '+p.y+')')
    for(const {a,b,g,line,hit,arrow,p} of lines){
      const dx=b.x-a.x,dy=b.y-a.y
      const length=Math.max(0,Math.hypot(dx,dy)-a.r-b.r-8)
      g.setAttribute('transform','translate('+a.x+' '+a.y+') rotate('+Math.atan2(dy,dx)*180/Math.PI+') translate('+(a.r+4)+' 0)')
      line.setAttribute('x2',length)
      hit.setAttribute('x2',length)
      arrow.setAttribute('d','M'+length+' 0l-10 -5v10Z'+(p.ba?' M0 0l10 -5v10Z':''))
    }
  }
  function highlight(){
    const ids=new Set(selectedPair?[selectedPair.a,selectedPair.b]:selection?[selection]:[])
    for(const l of lines){
      const show=selectedPair?selectedPair===l.p:!selection||l.a.id===selection||l.b.id===selection
      l.g.style.opacity=show?1:.1
      if(show){ids.add(l.a.id);ids.add(l.b.id)}
    }
    for(const p of points.values()) p.g.style.opacity=!selectedPair&&!selection||ids.has(p.id)?1:.2
  }
  function details(p){
    selection=null;selectedPair=p;highlight()
    info.replaceChildren()
    el(info,'strong',name(p.a)+' → '+name(p.b)+' '+p.ab+' 次（推测 '+p.inferredAB+'） · 反向 '+p.ba+' 次（推测 '+p.inferredBA+'） · 双向 '+p.mutual+' 对')
    el(info,'div','明确 '+(p.count-p.inferred)+' 次（@ '+p.mentions+'、引用 '+p.replies+'，同条去重） · 推测 '+p.inferred+' 次 · 强度 '+p.weight)
    for(const s of p.samples){
      action(info,'['+s.kind+'] '+name(s.user)+'　'+(byMessage.get(s.id)?.text||'非文本消息'),()=>ctx.locate(s.id))
    }
  }
  function focus(id){
    selection=id;selectedPair=null;highlight()
    info.replaceChildren()
    const n=points.get(id)
    if(!n){
      if(!pairs.length) el(info,'strong','暂无可识别互动，请扩大日期范围。')
      else if(!lines.length) el(info,'strong','筛选后没有连线，请降低最低次数。')
      else{
        const bridge=ranking.filter(n=>n.partners.some(i=>points.get(i).community!==n.community)&&n.between>0).sort((a,b)=>b.between-a.between)[0]
        const host=[...nodes].sort((a,b)=>b.reach-a.reach)[0]
        el(info,'strong','社交中心　'+name(ranking[0].id)+(bridge?'　 ·　跨社群连接者　'+name(bridge.id):''))
        if(host?.reach) el(info,'div','话题带动者　'+name(host.id)+' · 发起 '+host.starts+' 段讨论，吸引 '+host.reach+' 人次参与')
      }
      el(info,'div','拖动成员或画布，滚轮缩放。点击成员查看直接关系，点击连线查看原话。')
      return
    }
    el(info,'strong',name(id)+' · '+n.partners.length+' 位互动对象 · 主动 '+n.outgoing+' 次 · 被动 '+n.incoming+' 次')
    el(info,'div','度中心性 '+pct(n.degree)+' · 加权度 '+n.weighted+' · 中介中心性 '+pct(n.between)+' · 影响力（PageRank） '+pct(n.rank))
    el(info,'div','发起 '+n.starts+' 段讨论 · 其他成员参与 '+n.reach+' 人次 · 高频对象 '+(n.partners.slice(0,4).map(name).join('、')||'暂无'))
  }
  filter()
  el(left,'strong','群内关系总结')
  el(left,'p',ctx.ai?.network?.summary||'运行智能分析后，可查看群内的交流特点。')
  el(left,'small','仅反映聊天互动，不代表现实关系亲疏。实线含明确互动，虚线仅为推测。@ 或引用计 1，分钟内交替接话推测计 0.25。间隔超过 10 分钟视为新讨论。节点大小按加权度，影响力按有向互动的 PageRank 计算。最低次数仅筛选连线。'+(sampled?'大群中介中心性为采样估计。':''))
  simulate([...points.values()],lines,chart,draw,spread)
}

// Damped springs and charge repulsion. Sample distant forces on large graphs.
function simulate(points,edges,chart,draw,spread){
  let tick=0
  const step=()=>{
    if(!chart.isConnected) return
    const cooling=1-tick/120
    for(let i=0;i<points.length;i++){
      const a=points[i]
      a.vx+=(325-a.x)*.006
      a.vy+=(218-a.y)*.009
      const stride=Math.ceil(points.length/300)
      for(let j=i+1+tick%stride;j<points.length;j+=stride){
        const b=points[j],dx=b.x-a.x,dy=b.y-a.y
        const d=Math.max(1,Math.hypot(dx,dy))
        const force=(2400/(d*d)+Math.max(0,a.r+b.r+49-d)*.13)/d
        a.vx-=force*dx; b.vx+=force*dx
        a.vy-=force*dy; b.vy+=force*dy
      }
    }
    for(const {a,b,p} of edges){
      const dx=b.x-a.x, dy=b.y-a.y,d=Math.max(1,Math.hypot(dx,dy))
      const force=(d-130-85/Math.sqrt(p.weight+1))*.033/d/Math.max(1,Math.sqrt(Math.max(a.partners.length,b.partners.length)/5))
      a.vx+=dx*force;b.vx-=dx*force
      a.vy+=dy*force;b.vy-=dy*force
    }
    for(const a of points){
      if(a.pinned) continue
      a.vx*=.68;a.vy*=.68
      a.x=Math.max(325-281*spread,Math.min(325+281*spread,a.x+cooling*a.vx))
      a.y=Math.max(235-200*spread,Math.min(235+182*spread,a.y+cooling*a.vy))
    }
    draw()
    if(++tick<120) requestAnimationFrame(step)
  }
  step()
}
