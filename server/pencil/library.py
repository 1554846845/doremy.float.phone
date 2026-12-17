# Mounted with the installed EbbingFlow server, reusing its identity and DB clients.
@app.post("/library")
async def phone_library(request: Request, body: dict):
    import os
    import secrets
    from memory.sql.pool import get_db
    secret = os.environ.get("PHONE_LIBRARY_KEY")
    if not secret or not secrets.compare_digest(request.headers.get("x-phone-library",""), secret):
        raise HTTPException(403)
    uid = _require_user_access(body["user_id"], body.get("user_token"), request=request) if body.get("user_id") else identity_config.user_id
    action = body.get("action","list")
    query = str(body.get("query",""))[:120]
    skip = min(1000000,max(0,int(body.get("page",0))))*15
    if action not in ("list","edit","remove"):
        raise HTTPException(400)
    if body.get("graph"):
        match = """MATCH (e:Event {owner_id:$uid})
            WHERE coalesce(e.status,'active')='active' AND e.invalid_at IS NULL """
        async with global_db_driver.session(database=neo4j_config.database) as db:
            if action == "remove":
                result = await db.run(match+"""AND elementId(e)=$id
                    SET e.status='invalidated', e.invalid_at=toString(datetime())
                    RETURN count(e) AS n""", uid=uid,id=body["id"])
                if not (await result.single())["n"]:
                    raise HTTPException(409)
                return {"ok":True}
            if action != "list":
                raise HTTPException(400)
            result = await db.run(match+"""
                OPTIONAL MATCH (s:Entity {owner_id:$uid})-[:ACTOR_IN]->(e)
                OPTIONAL MATCH (o:Entity {owner_id:$uid})-[:OBJECT_OF]->(e)
                WITH e, coalesce(head(collect(s.name)),toString(e.subject),'…')+'  →  '+
                    coalesce(toString(e.predicate),'关联')+'  →  '+
                    coalesce(head(collect(o.name)),toString(e.object),'…') AS text
                WHERE toLower(text) CONTAINS toLower($q)
                RETURN elementId(e) AS id,text,toString(coalesce(e.record_time,e.created_at)) AS time
                ORDER BY time DESC,id SKIP $skip LIMIT 16""",uid=uid,q=query,skip=skip)
            return {"rows":[dict(r) async for r in result]}
    prefix = "[MEMORY_WRITE] "
    scope = """ role='user' AND substr(content,1,15)='[MEMORY_WRITE] '
        AND session_id IN (SELECT session_id FROM ef_chat_sessions WHERE user_id=?) """
    async with get_db() as conn:
        if action == "list":
            cursor = await conn.execute("""SELECT id,content,timestamp FROM ef_chat_messages WHERE """+scope+
                " AND instr(lower(substr(content,16)),lower(?))>0 ORDER BY id DESC LIMIT 16 OFFSET ?",(uid,query,skip))
            return {"rows":[{"id":str(r["id"]),"text":r["content"][len(prefix):],"time":r["timestamp"]}
                            for r in map(dict,await cursor.fetchall())]}
        mid = int(body["id"])
        args = (uid,mid,prefix+body["old"])
        where = " WHERE "+scope+" AND id=? AND content=?"
        if action == "edit":
            text = body["text"].strip()
            if not 0 < len(text) <= 60000:
                raise HTTPException(400)
            await conn.execute("UPDATE ef_chat_messages SET content=?"+where,(prefix+text,*args))
        else:
            await conn.execute("DELETE FROM ef_chat_messages"+where,args)
        cursor = await conn.execute("SELECT changes() as n")
        if dict(await cursor.fetchone())["n"] != 1:
            raise HTTPException(409)
        await conn.commit()
    for live in [session,user_sessions.get(uid)]:
        if live and live.user_id == uid:
            if action == "edit":
                for msg in live.history:
                    if str(getattr(msg,"msg_id",None)) == str(mid):
                        msg.content = prefix+text
            else:
                live.history[:] = [m for m in live.history if str(getattr(m,"msg_id",None)) != str(mid)]
    return {"ok":True}
