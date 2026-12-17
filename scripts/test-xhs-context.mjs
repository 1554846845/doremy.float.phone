import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {resolveNote, contextFor} from "../server/heartbeat-daemon/xhs.mjs";

const ref = {feed_id:"0123456789abcdef01234567",xsec_token:"token+/="};
test("短链相对跳转，签名仅解码一次，拒绝站外跳转及无签名链接", async ()=>{
  const url = "https://xhslink.com/a/test";
  const redirects = ["/b","https://www.xiaohongshu.com/discovery/item/"+ref.feed_id+"?xsec_token=token%2B%2F%3D"];
  const request = async ()=>new Response(null,{status:302,headers:{location:redirects.shift()}});
  assert.deepEqual(await resolveNote(url,request),ref);
  redirects.push("https://evilxiaohongshu.com/explore/"+ref.feed_id+"?xsec_token=bad");
  await assert.rejects(resolveNote(url,request),/unresolved/);
  await assert.rejects(resolveNote(url,async()=>new Response("")),/unresolved/);
});

const c={request:{url:"https://vision.example/v1/chat/completions",providerKind:"openai-compatible",body:{model:"test"}}};
const row={comment_id:"reply",from:{user_id:"guest",nickname:"同名"},comment_text:"原话"};
const note={noteId:ref.feed_id,user:{userId:"author"},desc:"全文".repeat(9000),title:"主题",imageList:[]};
const parent={id:"parent",userInfo:{userId:"role"},content:"上文",subComments:[{id:"reply",content:"原话",userInfo:{userId:"guest"}}]};
const read = n=>async (_,name,args)=>{
  assert.equal(name,"get_feed_detail");
  assert.equal(args.xsec_token,ref.xsec_token);
  const data={note:n,comments:{list:args.click_more_replies?[parent]:[]}};
  return {content:[{text:JSON.stringify({data})}]};
};
test("完整正文和楼中楼，身份按 UID，原帖编辑或身份不一致时拒绝发布",async()=>{
  const snapshot=await contextFor({},c,ref,row,read(note));
  assert.equal(snapshot.context.body,note.desc);
  assert.equal(snapshot.context.thread.length,2);
  assert.match(snapshot.context.recipient.identity,/外部/);
  await assert.rejects(contextFor({},c,ref,row,read({...note,desc:"编辑后"}),snapshot),/changed/);
  await assert.rejects(contextFor({},c,ref,{...row,from:{...row.from,user_id:"other"}},read(note)),/mismatch/);
  await assert.rejects(contextFor({},c,ref,row,read({...note,imageList:null})),/incomplete/);
  await assert.rejects(contextFor({},c,ref,row,read({...note,type:"video"})),/video/);
});
function vision(t,bytes,failAt=0){
  let calls=0;
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    if(String(url).includes("xhscdn.com")) return new Response(bytes,{headers:{"content-type":"image/jpeg"}});
    assert.equal(url,c.request.url);
    const body=JSON.parse(init.body);
    assert.match(body.messages[0].content[1].image_url.url,/^data:image\/jpeg;base64,.+/);
    const content=JSON.stringify({ok:++calls!==failAt,scene:"画面",ocr:"文字"+calls});
    return Response.json({choices:[{message:{content}}]});
  });
}
test("逐图识别，任何一张失败则整帖不回复",async t=>{
  const n={...note,imageList:[1,2].map(i=>({urlDefault:"https://pic.xhscdn.com/"+i}))};
  vision(t,"image",4);
  assert.deepEqual((await contextFor({},c,ref,row,read(n))).context.vision.map(x=>x.ocr),["文字1","文字2"]);
  await assert.rejects(contextFor({},c,ref,row,read(n)),/incomplete vision/);
});
test("真实 MP4 四次抽帧及视觉请求",{skip:!process.env.FFMPEG_PATH},async t=>{
  const bytes=execFileSync(process.env.FFMPEG_PATH,["-loglevel","error","-f","lavfi","-i","testsrc2=size=160x120:rate=15","-t","2","-c:v","mpeg4","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"],{windowsHide:true});
  vision(t,bytes);
  const stream={masterUrl:"https://video.xhscdn.com/test.mp4",duration:2000};
  const n={...note,type:"video",video:{media:{stream:{h264:[stream]}}}};
  const result=await contextFor(process.env,c,ref,row,read(n));
  assert.deepEqual(result.context.vision.map(x=>x.seconds),["0.160","0.720","1.280","1.800"]);
});
