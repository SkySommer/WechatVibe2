"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");
const { seed } = require("./helpers/view-state-harness.cjs");

const source = readFileSync(require.resolve("../chatui/app.js"), "utf8").replace(/\r/g, "");
const group = "fake@chatroom";

function body(signature) {
  const first = source.indexOf(signature);
  assert.ok(first >= 0);
  return source.slice(first, source.indexOf("\n}\n", first) + 3);
}
function setup() {
  const timers = [], posts = [], profiles = [], nodes = new Map();
  const byId = id => {
    if (!nodes.has(id)) nodes.set(id, {});
    return nodes.get(id);
  };
  const context = vm.createContext({
    byId, text(id, value) { byId(id).textContent = value; },
    renderSessions() {}, setIntentActionState() {}, setStripStatus() {},
    cancelLocalProfilePoll() {}, cancelApiPortraitPoll() {}, cancelRecentIntentWork() {}, cancelApiInsightWork() {},
    setTimeout(cb) { timers.push(cb); }, clearTimeout() {},
    loadProfile(member, retry) { profiles.push({ member, retry }); },
    async api(path, options) {
      assert.equal(path, "/api/conversation-selection");
      const request = options && JSON.parse(options.body);
      if (request) posts.push(request);
      return { account: "test", selectedSessions:[group], requestedSessions: request?.requested ? [group] : [],
        stoppingSessions: request && !request.requested ? [group] : [] };
    },
  });
  seed(context, { currentAccount:"test", currentUser:group, view:"persona",
    sessions:new Map([[group, {username:group,isGroup:true}]]), selectedConversations:new Set([group]),
    messageSourceReady:true, modelSourceSnapshot:{sourceId:"api:test"} });
  vm.runInContext(["function validConversationSelection(", "async function requestConversationAnalysis(",
    "async function analyzeConversations(", "async function preloadSessionWindows("].map(body).join("\n"), context);
  return {context, timers, posts, profiles, status:byId("groupTaskStatus"), button:byId("btnGroupTask"),
    request:scope=>context.requestConversationAnalysis(group,scope)};
}

test("群画像明确启动一次，等待后端排空后才能从断点再启动", async () => {
  const {context,request,posts,profiles,button,status,timers} = setup();
  context.showGroupTask();
  assert.equal(status.textContent, "等待分析");
  assert.equal(button.textContent, "开始分析");
  assert.equal(await context.preloadSessionWindows("test",context.chatState.sessions,1), true);
  assert.equal(posts.length,0);
  const starting = request();
  assert.equal(button.disabled,true);
  assert.equal(await request(),false);
  assert.equal(await starting,true);
  assert.equal(profiles.length,1);
  assert.equal(status.textContent,"正在分析");
  assert.equal(button.textContent,"结束分析");
  context.showGroupTask("failed");
  assert.equal(status.textContent,"分析失败");
  context.showGroupTask("completed");
  assert.equal(status.textContent,"分析完成");
  assert.equal(await request(),true);
  assert.equal(status.textContent,"正在停止");
  assert.equal(button.disabled,true);
  assert.equal(context.conversationAnalysisRequested(group),false);
  assert.equal(await request(),false);
  assert.equal(profiles.length,1);
  await timers.shift()();
  assert.equal(status.textContent,"已停止");
  assert.equal(button.disabled,false);
  assert.equal(await request(),true);
  assert.deepEqual(posts.map(p=>p.requested),[true,false,true]);
  assert.equal(profiles.at(-1).retry,true);
});

test("四页单独启动不触发群画像或后台模型扫描",async()=>{
  const {context,request,posts,profiles}=setup();
  assert.equal(await request("plus"),true);
  assert.equal(context.conversationAnalysisRequested(group),false);
  assert.equal(context.conversationAnalysisRequested(group,"plus"),true);
  await context.analyzeConversations([group],true);
  assert.equal(await request("plus"),true);
  assert.deepEqual(posts.map(p=>p.requested),[true,false]);
  assert.equal(profiles.length,0);
});

test("停止期间切换账号，旧轮询不能更新新账号状态", async()=>{
  const {context,request,timers,profiles}=setup();
  await request();
  await request();
  context.chatState.currentAccount="other";
  context.chatState.conversationSelectionGeneration++;
  context.chatState.groupTasks.clear();
  await timers.shift()();
  assert.equal(profiles.length,1);
  assert.equal(context.chatState.groupTasks.size,0);
});
