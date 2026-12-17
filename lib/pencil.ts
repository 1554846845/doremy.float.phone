import { serviceDefault } from "./service-defaults";
import { loadMediaBlob, storeMediaBlob } from "./media-cache-storage";

export const pencilPrompt = '当用户请你画蜡笔画、钢笔淡彩或代码画时，输出一个 <pencil>{"style":"crayon","ops":[["oval","#ef9651",400,205,65,65],["fill","#8aa980",0,500,400,320,800,480,800,600,0,600],["line","#474255",3,300,400,310,330,345,300]]}</pencil> 代码块。按主题重新构图，多层细节，留白。画布800×600，原点左上，style为crayon或penwash。最多300个操作，先铺色再勾线，细节用短笔触。手写题字用["text","#493828",100,80,32,"春日"]，参数为颜色、左上角x,y、字号12到96、单行文字1到40字，预留足够宽度，颜色#RRGGBB。oval参数为中心x,y,半径rx,ry；fill为多边形点对，line为线宽1到16和折线点对，各最多32点。';
export const pencilKey = "phone.pencil.url";
export function pencilUrl() { return localStorage.getItem(pencilKey)?.trim() || serviceDefault("draw") }
export function asData(blob:Blob) {
    return new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(Error("图片读取失败"));
        reader.readAsDataURL(blob);
    });
}
export async function boardImage(ref:string) {
    if(/^data:image\/(png|jpeg|webp);base64,/.test(ref)) return ref;
    const item = await loadMediaBlob(ref);
    if(!item) throw Error("图片已不在本机");
    return asData(item.blob);
}
export async function paint(code:string, base?:Blob, signal?:AbortSignal) {
    const spec=JSON.parse(code.trim().replace(/^\x60{3}(?:json)?\s*/i,"").replace(/\x60{3}$/,""));
    const url=new URL(pencilUrl(),location.origin);
    if(!/^https?:$/.test(url.protocol)||url.username||url.password) throw Error("请检查画画接口地址");
    const controller=new AbortController();
    const stop=()=>controller.abort();
    const timer=setTimeout(stop,180000);
    signal?.addEventListener("abort",stop);
    let blob:Blob;
    try {
        signal?.throwIfAborted();
        const r=await fetch(url,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({style:spec.style,ops:spec.ops,transparent:!!base}),signal:controller.signal});
        if(!r.ok || !r.headers.get("content-type")?.startsWith("image/png")) throw Error("绘图失败 HTTP "+r.status);
        blob=await r.blob();
    } finally {clearTimeout(timer);signal?.removeEventListener("abort",stop)}
    if(base) {
        const canvas=document.createElement("canvas");
        canvas.width=1200; canvas.height=900;
        const ctx=canvas.getContext("2d")!;
        for(const layer of [base,blob]){
            const img=await createImageBitmap(layer);
            ctx.drawImage(img,0,0,1200,900);
            img.close();
        }
        blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("合成失败"))));
    }
    const label=spec.style==="crayon"?"蜡笔画":"钢笔淡彩";
    return {content:label,mediaType:"image" as const,mediaUrl:await storeMediaBlob(blob,"image/png","image"),mediaData:{label}};
}
