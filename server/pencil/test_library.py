"""Exercise production mutations against a disposable SQLite database."""
import asyncio
import os
import sqlite3
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

app = SimpleNamespace(post=lambda _: lambda f: f)
Request = dict
identity_config = SimpleNamespace(user_id="sample")
session = None
user_sessions = {}
HTTPException = ValueError
os.environ["PHONE_LIBRARY_KEY"] = "fixture"
request = SimpleNamespace(headers={"x-phone-library":"fixture"})
db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.executescript("""
create table ef_chat_sessions(session_id,user_id);
create table ef_chat_messages(id,role,session_id,content,timestamp);
insert into ef_chat_sessions values ('a','sample'),('b','else');
insert into ef_chat_messages values
 (1,'user','a','[MEMORY_WRITE] hello','now'),
 (2,'user','b','[MEMORY_WRITE] hello','now'),
 (3,'user','a','[MEMORY_RECALL] hello','now');
""")


class Cursor:
    def __init__(self, cursor):
        self.cursor = cursor

    async def fetchall(self):
        return self.cursor.fetchall()

    async def fetchone(self):
        return self.cursor.fetchone()


class Connection:
    async def execute(self, *args):
        return Cursor(db.execute(*args))

    async def commit(self):
        db.commit()


@asynccontextmanager
async def get_db():
    yield Connection()


sys.modules["memory.sql.pool"] = SimpleNamespace(get_db=get_db)
exec(Path(__file__).with_name("library.py").read_text(encoding="utf8"))


async def run():
    assert len((await phone_library(request,{}))["rows"]) == 1
    await phone_library(request,dict(action="edit",id="1",old="hello",text="winter"))
    assert (await phone_library(request,dict(query="win")))["rows"][0]["text"] == "winter"
    for i in ["1","2","3"]:
        try:
            await phone_library(request,dict(action="remove",id=i,old="hello"))
        except ValueError as error:
            assert error.args == (409,)
        else:
            raise AssertionError("stale, foreign or recall row removed")
    await phone_library(request,dict(action="remove",id="1",old="winter"))
    assert not (await phone_library(request,{}))["rows"]
    assert db.execute("select count(*) from ef_chat_messages").fetchone()[0] == 2
    print("Isolated search, edit, conflict, owner checks, deletion passed")


asyncio.run(run())
