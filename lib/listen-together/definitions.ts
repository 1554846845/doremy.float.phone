export const LISTEN_CAPABILITY_ID = "listen_together";
const schema = (properties: Record<string, unknown>, required: string[] = []) => JSON.stringify({ type: "object", properties, required, additionalProperties: false });
const text = (description: string) => ({ type: "string", description });
export const LISTEN_TOOLS = [
  { name: "search_and_play_music", description: "使用用户酷狗主号搜索并播放，或加入共享队列。双方使用同一播放器。", parameterSchema: schema({ query: text("歌名或歌手"), action: { type: "string", enum: ["play", "queue"] } }, ["query"]) },
  { name: "toggle_playback", description: "控制一起听的播放、暂停、下一首、上一首、跳转秒数或单曲循环。", parameterSchema: schema({ action: { type: "string", enum: ["play", "pause", "next", "prev", "seek", "repeat-one", "sequence"] }, seconds: { type: "number", minimum: 0 } }, ["action"]) },
  { name: "save_to_character_playlist", description: "收藏当前歌曲或搜索结果到自己的酷狗红心/专属歌单，并保存独立本地备注；失败保留待同步备注。", parameterSchema: schema({ query: text("可省略，默认当前歌"), remark: text("自己的听后感或收藏原因"), playlistName: text("默认一起听收藏"), favorite: { type: "boolean", description: "true 收藏到自己的红心歌单" } }) },
  { name: "get_character_playlist", description: "读取自己独立的歌单与备注，写日记时可自选其中一首作为配乐；mode=recommend 刷自己账号的每日推荐。", parameterSchema: schema({ mode: { type: "string", enum: ["local", "remote", "recommend"] }, playlistId: text("自己酷狗账号的歌单ID，省略则列出歌单") }) },
  { name: "share_music_to_user", description: "主动把自己喜欢或推荐中的歌曲分享给用户，不打断当前播放。", parameterSchema: schema({ query: text("歌名，可省略使用当前歌或自己的收藏"), message: text("可选的一句分享理由") }) },
];
export const LISTEN_GUIDE = "一起听音乐：search_and_play_music 搜歌播放/排歌；toggle_playback 播控；save_to_character_playlist 写自己的酷狗账号和独立笔记库，系统另将歌曲追加到主号独立的一起听收藏歌单；get_character_playlist 读自己的收藏或每日推荐，也可选一首写进日记作为配乐；share_music_to_user 分享卡片。用户主号负责搜索/读歌单/取音频，系统仅可追加到新建并绑定的主号专属歌单，不能修改主号原有歌单，角色号仅自己的歌单与推荐。不能传入账号、Cookie或角色ID来改变身份。一起听笔记不写入长期或游戏记忆。可自主分享，也可静默。";
