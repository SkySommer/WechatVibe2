const test=require('node:test')
const assert=require('node:assert/strict')
const source=import('../chatui/plus/network.js')
const people=[{id:'a'},{id:'b'},{id:'c'}]
function msg(id,user,reply,mentions=[]){
  return {id,user,reply,mentions,text:'内容',time:id*10000}
}
test('网络：引用和多次提及同一人只产生一条互动，忽略自身和未知用户',async()=>{
  const {compute}=await source
  const {nodes,pairs}=compute([msg(1,'a','b',['b','b','a','unknown']),msg(2,'b','a'),msg(3,'b','c')],people)
  assert.equal(pairs.length,2)
  assert.equal(pairs[0].mentions,1)
  assert.equal(pairs[0].replies,2)
  assert.equal(pairs[0].count,2)
  assert.equal(pairs[0].mutual,1)
  assert.equal(nodes[1].incoming,1)
  assert.equal(nodes[1].outgoing,2)
  assert.equal(nodes[1].degree,1)
  assert.equal(nodes[1].weighted,3)
  assert.equal(nodes[1].between,1)
  assert.equal(nodes[0].between,0)
  assert.ok(nodes[1].rank>nodes[0].rank)
  assert.ok(Math.abs(nodes.reduce((s,n)=>s+n.rank,0)-1)<1e-9)
  assert.deepEqual(nodes[1].partners,['a','c'])
})
test('网络：推测仅限一分钟内交替接话，话题参与者按段去重',async()=>{
  const {compute}=await source
  const {nodes,pairs}=compute([msg(1,'a'),msg(2,'b'),msg(3,'a'),msg(10,'b'),msg(75,'a')],people)
  assert.equal(pairs[0].inferred,1)
  assert.equal(pairs[0].weight,.25)
  assert.equal(nodes[0].starts,2)
  assert.equal(nodes[0].reach,1)
  assert.equal(nodes[2].weighted,0)
})
test('网络：独立社群、无发言与错误模型格式',async()=>{
  const {compute,analyze}=await source
  const network=compute([msg(1,'a','b'),msg(2,'d','c')],people)
  const [a,b,c,d]=network.nodes
  assert.equal(a.community,b.community)
  assert.equal(c.community,d.community)
  assert.notEqual(a.community,c.community)
  assert.deepEqual(compute([],[]).nodes,[])
  await assert.rejects(analyze({network,members:people,ask:async()=>({summary:42})}),/格式/)
})

test('网络：按任意边界追加与全量完全一致，保留有向样本、同分排序和讨论参与状态',async()=>{
  const {compute}=await source
  const messages=[
    msg(1,'a'),msg(2,'b'),msg(3,'a'),msg(4,'a','c'),msg(5,'b','c'),
    msg(6,'c','a'),msg(7,'b','a'),msg(8,'a','b'),msg(9,'c','b'),
    ...Array.from({length:10},(_,i)=>msg(10+i,'b','c')),
    msg(20,'c',null,['b']),msg(84,'a'),msg(85,'b'),msg(86,'a')
  ]
  const full=compute(messages,people)
  for(let i=0;i<=messages.length;i++){
    const old=messages.slice(0,i)
    const previous={network:compute(old,people),messages:old.slice(-2)}
    const snapshot=structuredClone(previous)
    assert.deepEqual(compute(messages.slice(i),people,previous),full)
    assert.deepEqual(previous,snapshot)
  }
})
