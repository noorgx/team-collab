"""Writes docs/diagrams/architecture.drawio (9 pages). Run: python scripts/generate_diagrams.py
Export: draw.io -x -f png -p <page, from 1> -o docs/diagrams/<n>.png docs/diagrams/architecture.drawio
"""

import pathlib
from xml.sax.saxutils import escape

OUT = pathlib.Path(__file__).resolve().parent.parent / "docs" / "diagrams" / "architecture.drawio"

# One color meaning on every page
OURS = "#1971C2"  # built in this repo
EXT = "#E8590C"  # outside systems and people's tools
DATA = "#2B8A3E"  # data stores, queues, caches
INFRA = "#495057"  # hosting, CI, network
RED = "#C92A2A"  # failure path
GREY = "#868E96"
FILL = {OURS: "#E7F5FF", EXT: "#FFF4E6", DATA: "#EBFBEE", INFRA: "#F1F3F5", RED: "#FFF5F5"}

# AWS architecture icon colors (official categories)
AWS_COMPUTE = "#ED7100"
AWS_DB = "#C925D1"
AWS_STORAGE = "#7AA116"
AWS_NET = "#8C4FFF"
AWS_SEC = "#DD344C"
AWS_MGMT = "#E7157B"
AWS_APP = "#E7157B"


class Page:
    def __init__(self, key, name, w=1500, h=900):
        self.key, self.name, self.w, self.h = key, name, w, h
        self.cells, self.n = [], 1

    def id(self):
        self.n += 1
        return f"{self.key}{self.n}"

    def add(self, style, value="", x=0, y=0, w=120, h=60, parent="1", edge=False, src=None, tgt=None, points=None):
        cid = self.id()
        a = f'id="{cid}" value="{escape(value, {chr(34): "&quot;"})}" style="{style}" parent="{parent}"'
        if edge:
            a += ' edge="1"' + (f' source="{src}"' if src else "") + (f' target="{tgt}"' if tgt else "")
            pts = ""
            if points:
                pts = '<Array as="points">' + "".join(f'<mxPoint x="{px}" y="{py}"/>' for px, py in points) + "</Array>"
            geo = f'<mxGeometry relative="1" as="geometry">{pts}</mxGeometry>'
        else:
            a += ' vertex="1"'
            geo = f'<mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/>'
        self.cells.append(f"<mxCell {a}>{geo}</mxCell>")
        return cid

    def title(self, text, sub=""):
        self.add("text;html=1;fontSize=20;fontStyle=1;align=left;verticalAlign=middle;", text, 40, 16, 1000, 32)
        if sub:
            self.add(
                "text;html=1;fontSize=12;fontColor=#495057;align=left;verticalAlign=middle;", sub, 40, 46, 1300, 22
            )

    def box(self, label, x, y, w, h, color, bold=False, size=12):
        return self.add(
            f"rounded=1;arcSize=8;html=1;whiteSpace=wrap;fillColor={FILL.get(color, '#FFFFFF')};strokeColor={color};"
            f"strokeWidth=1.5;fontSize={size};{'fontStyle=1;' if bold else ''}",
            label,
            x,
            y,
            w,
            h,
        )

    def db(self, label, x, y, w=120, h=74, color=DATA):
        return self.add(
            f"shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=10;html=1;whiteSpace=wrap;fillColor={FILL[color]};"
            f"strokeColor={color};strokeWidth=1.5;fontSize=11;",
            label,
            x,
            y,
            w,
            h,
        )

    def queue(self, label, x, y, w=150, h=48):
        return self.add(
            f"shape=mxgraph.basic.layered_rect;dx=8;html=1;whiteSpace=wrap;fillColor={FILL[DATA]};strokeColor={DATA};"
            "strokeWidth=1.5;fontSize=11;",
            label,
            x,
            y,
            w,
            h,
        )

    def redis(self, label, x, y, size=54):
        # Official Redis logo shape from the draw.io "mscae" / "cisco" set is not stable; use the AWS ElastiCache icon.
        return self.aws("elasticache_for_redis", label, x, y, AWS_DB, size)

    def group(self, label, x, y, w, h, color, dashed=True):
        return self.add(
            f"rounded=1;arcSize=3;html=1;fillColor=none;{'dashed=1;' if dashed else ''}strokeColor={color};strokeWidth=2;"
            f"verticalAlign=top;align=left;spacingLeft=10;spacingTop=4;fontStyle=1;fontColor={color};fontSize=12;",
            label,
            x,
            y,
            w,
            h,
        )

    def aws_group(self, kind, label, x, y, w, h, stroke, dashed=False):
        icons = {
            "cloud": "group_aws_cloud_alt",
            "region": "group_region",
            "vpc": "group_vpc2",
            "public": "group_security_group",
            "private": "group_security_group",
            "az": None,
        }
        icon = icons.get(kind)
        style = (
            f"points=[];outlineConnect=0;html=1;whiteSpace=wrap;fontSize=12;fontStyle=1;container=1;collapsible=0;"
            f"recursiveResize=0;shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.{icon};strokeColor={stroke};fillColor=none;"
            f"verticalAlign=top;align=left;spacingLeft=30;fontColor={stroke};{'dashed=1;' if dashed else 'dashed=0;'}"
            if icon
            else f"rounded=0;html=1;fillColor=none;dashed=1;strokeColor={stroke};verticalAlign=top;align=center;fontColor={stroke};fontSize=12;fontStyle=1;"
        )
        return self.add(style, label, x, y, w, h)

    def aws(self, res, label, x, y, color, size=54):
        return self.add(
            f"sketch=0;outlineConnect=0;fontColor=#232F3E;gradientColor=none;fillColor={color};strokeColor=#ffffff;dashed=0;"
            f"verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;fontSize=11;fontStyle=0;aspect=fixed;"
            f"shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.{res};labelBackgroundColor=#FFFFFF;",
            label,
            x,
            y,
            size,
            size,
        )

    def person(self, label, x, y):
        return self.add(
            "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;fontSize=12;"
            "strokeColor=#343A40;fillColor=#FFFFFF;",
            label,
            x,
            y,
            30,
            56,
        )

    def arrow(self, s, t, label="", color=GREY, dashed=False, points=None, both=False):
        return self.add(
            f"edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;endFill=1;strokeColor={color};strokeWidth=1.5;"
            f"fontSize=10;labelBackgroundColor=#FFFFFF;{'dashed=1;' if dashed else ''}{'startArrow=block;startFill=1;' if both else ''}",
            label,
            edge=True,
            src=s,
            tgt=t,
            points=points,
        )

    def line(self, s, t, label=""):
        return self.add(
            f"endArrow=none;html=1;strokeColor={GREY};fontSize=10;labelBackgroundColor=#FFFFFF;",
            label,
            edge=True,
            src=s,
            tgt=t,
        )

    def text(self, label, x, y, w=300, h=24, size=11, bold=False, color="#212529", align="left"):
        return self.add(
            f"text;html=1;whiteSpace=wrap;align={align};verticalAlign=middle;fontSize={size};fontColor={color};"
            f"{'fontStyle=1;' if bold else ''}",
            label,
            x,
            y,
            w,
            h,
        )

    def legend(self, x, y):
        self.text("Legend", x, y, 120, 20, 12, True)
        for i, (c, t) in enumerate(
            [
                (OURS, "Built in this repo"),
                (EXT, "Outside system / user tool"),
                (DATA, "Data store / queue / cache"),
                (INFRA, "Hosting / CI / network"),
                (RED, "Failure path"),
            ]
        ):
            self.add(
                f"rounded=1;html=1;fillColor={FILL[c]};strokeColor={c};strokeWidth=1.5;", "", x, y + 26 + i * 22, 16, 14
            )
            self.text(t, x + 24, y + 21 + i * 22, 190, 22, 11)

    def table(self, title, fields, x, y, color=DATA, w=240):
        h = 26 + 16 * len(fields)
        cid = self.add(
            f"swimlane;fontStyle=1;startSize=26;fillColor={FILL.get(color, '#fff')};strokeColor={color};html=1;fontSize=12;",
            title,
            x,
            y,
            w,
            h,
        )
        self.add(
            "text;html=1;align=left;verticalAlign=top;spacingLeft=6;fontSize=10;whiteSpace=wrap;",
            "<br>".join(fields),
            0,
            26,
            w,
            h - 26,
            parent=cid,
        )
        return cid

    def az(self, path, label, x, y, size=50):
        return self.add(
            f"image;aspect=fixed;html=1;points=[];align=center;fontSize=11;image=img/lib/azure2/{path}.svg;"
            "verticalLabelPosition=bottom;verticalAlign=top;labelBackgroundColor=#FFFFFF;",
            label,
            x,
            y,
            size,
            size,
        )

    def phone(self, label, x, y, color=OURS):
        return self.add(
            f"shape=mxgraph.android.phone2;strokeWidth=2;html=1;fillColor={FILL[color]};strokeColor={color};"
            "verticalLabelPosition=bottom;verticalAlign=top;fontSize=11;whiteSpace=wrap;",
            label,
            x,
            y,
            50,
            90,
        )

    def state(self, label, x, y, color=OURS, w=150, h=50):
        return self.add(
            f"rounded=1;arcSize=30;html=1;whiteSpace=wrap;fillColor={FILL[color]};strokeColor={color};fontSize=11;",
            label,
            x,
            y,
            w,
            h,
        )

    def dot(self, x, y):
        return self.add("ellipse;html=1;fillColor=#212529;strokeColor=none;", "", x, y, 20, 20)

    def xml(self):
        edges = [c for c in self.cells if 'edge="1"' in c]
        others = [c for c in self.cells if 'edge="1"' not in c]
        body = '<mxCell id="0"/><mxCell id="1" parent="0"/>' + "".join(edges + others)
        return (
            f'<diagram id="{self.key}" name="{escape(self.name)}"><mxGraphModel dx="{self.w}" dy="{self.h}" grid="1" gridSize="10" '
            f'guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="{self.w}" '
            f'pageHeight="{self.h}" math="0" shadow="0"><root>{body}</root></mxGraphModel></diagram>'
        )


pages = []


def msg(p, xs, a, b, label, y, color="#212529"):
    p.add(
        f"endArrow=block;endFill=1;html=1;strokeColor={color};fontSize=10;labelBackgroundColor=#FFFFFF;verticalAlign=bottom;fontColor={color};",
        label,
        edge=True,
    )
    p.cells[-1] = p.cells[-1].replace(
        '<mxGeometry relative="1" as="geometry"></mxGeometry>',
        f'<mxGeometry relative="1" as="geometry"><mxPoint x="{xs[a]}" y="{y}" as="sourcePoint"/><mxPoint x="{xs[b]}" y="{y}" as="targetPoint"/></mxGeometry>'
        if a != b
        # A call to itself: a short loop to the right of the lifeline.
        else f'<mxGeometry relative="1" as="geometry"><mxPoint x="{xs[a]}" y="{y - 8}" as="sourcePoint"/><mxPoint x="{xs[a]}" y="{y + 8}" as="targetPoint"/>'
        f'<Array as="points"><mxPoint x="{xs[a] + 40}" y="{y - 8}"/><mxPoint x="{xs[a] + 40}" y="{y + 8}"/></Array></mxGeometry>',
    )


def lifelines(p, cols, top=90, gap=270, x0=60, height=780):
    xs = []
    for i, (n, c) in enumerate(cols):
        x = x0 + i * gap
        xs.append(x + 90)
        p.box(f"<b>{n}</b>", x, top, 180, 40, c)
        p.add(
            f"line;strokeWidth=1;direction=south;html=1;dashed=1;strokeColor={GREY};", "", x + 89, top + 40, 2, height
        )
    return xs


# ---------- 1. Context ----------
p = Page("ctx", "1 System context", 1450, 700)
p.title("System context (C4 level 1)", "Teams chat, plan on boards and share files in real time (showcase, fictional company)")
mem = p.person("Team member<br>(browser)", 60, 220)
own = p.person("Workspace owner", 60, 460)
app = p.box("<b>Teamspace</b><br>chat with threads, presence, typing,<br>kanban boards, files, notifications,<br>search by keyword and meaning,<br>AI thread summaries", 420, 260, 360, 140, OURS)
s3 = p.box("<b>Object storage</b><br>S3 (MinIO locally)", 900, 130, 280, 60, EXT)
llm = p.box("<b>Models</b><br>qwen3-embedding, qwen3.5 (local)<br>Claude Haiku 5.5 (cloud summaries)", 900, 260, 300, 70, EXT)
ops = p.box("<b>Operations</b><br>alarms, dashboards", 900, 400, 280, 60, INFRA)
p.arrow(mem, app, "websocket + HTTPS")
p.arrow(own, app, "invite, channels")
p.arrow(app, s3, "presigned uploads")
p.arrow(app, llm, "embed, summarize")
p.arrow(app, ops, "")
p.legend(1230, 520)
pages.append(p)

# ---------- 2. Containers ----------
p = Page("cnt", "2 Containers", 1500, 860)
p.title("Containers (C4 level 2)", "Any API instance serves any socket; Redis carries room emits between instances")
web = p.box("<b>Web app</b> (React, shadcn/ui)<br>socket.io-client, catch-up by seq", 60, 150, 260, 70, OURS)
lb = p.box("<b>Load balancer</b><br>nginx locally, ALB in AWS<br>websocket upgrade, no stickiness", 400, 150, 260, 80, INFRA)
a1 = p.box("<b>API instance 1</b> (NestJS)<br>REST + Socket.IO gateway", 760, 110, 280, 60, OURS)
a2 = p.box("<b>API instance 2</b> (NestJS)<br>REST + Socket.IO gateway", 760, 210, 280, 60, OURS)
rd = p.redis("Redis: pub/sub adapter,<br>presence, BullMQ", 1260, 150)
pg = p.db("PostgreSQL 17 + pgvector<br>messages (seq), boards,<br>files, notifications,<br>embeddings", 760, 380, 230, 120)
s3 = p.box("<b>S3 / MinIO</b><br>files (presigned PUT/GET)", 400, 420, 240, 60, DATA)
ai = p.box("<b>AI service</b> (FastAPI)<br>query embeddings, summaries", 1120, 360, 260, 60, OURS)
wk = p.box("<b>Embedding worker</b> (Python)<br>BullMQ consumer, 5 retries,<br>reconciler every 60 s", 1120, 470, 260, 80, OURS)
ol = p.box("<b>Ollama</b><br>qwen3-embedding 0.6B, qwen3.5 4B", 1120, 610, 260, 60, EXT)
p.arrow(web, lb, "wss / https")
p.arrow(lb, a1, "", points=[(700, 190), (700, 140)])
p.arrow(lb, a2, "", points=[(700, 190), (700, 240)])
p.arrow(a1, rd, "publish", points=[(1150, 140), (1150, 177)])
p.arrow(a2, rd, "", points=[(1150, 240), (1150, 177)])
p.arrow(a2, pg, "SQL")
p.arrow(web, s3, "upload / download", dashed=True, points=[(190, 450)])
p.arrow(a2, ai, "", points=[(1250, 240)])
p.arrow(rd, wk, "embed jobs", points=[(1420, 177), (1420, 510)])
p.arrow(wk, pg, "embeddings", points=[(875, 510)])
p.arrow(ai, ol, "", points=[(1090, 390), (1090, 640)])
p.arrow(wk, ol, "")
p.legend(60, 640)
pages.append(p)

# ---------- 3. Deployment ----------
p = Page("dep", "3 Deployment (AWS)", 1500, 820)
p.title("Deployment (AWS, Terraform)", "ALB with websockets in front of Fargate; Valkey for fan-out; RDS with pgvector; S3 files")
cust = p.box("<b>Team members</b><br>app.&lt;domain&gt;, api.&lt;domain&gt;", 40, 200, 220, 70, EXT)
cloud = p.aws_group("cloud", "AWS account (eu-west-1)", 300, 90, 1170, 700, "#232F3E")
vpc = p.aws_group("vpc", "VPC 10.91.0.0/16, 3 AZs", 470, 130, 980, 500, "#8C4FFF")
cf = p.aws("cloudfront", "CloudFront + S3<br>web app", 340, 380, AWS_NET)
waf = p.aws("waf", "WAF<br>managed rules", 340, 210, AWS_SEC)
alb = p.aws("application_load_balancer", "ALB, TLS 1.3<br>idle 120 s", 520, 210, AWS_NET)
api = p.aws("ecs", "Fargate: API<br>2 to 20 (CPU 60%)", 760, 210, AWS_COMPUTE)
red = p.aws("elasticache_for_redis", "ElastiCache Valkey<br>non-cluster, 2 nodes", 1000, 160, AWS_DB)
rds = p.aws("rds", "RDS PostgreSQL 17<br>pgvector, Multi-AZ", 1000, 330, AWS_DB)
ai = p.aws("ecs", "Fargate: AI service<br>+ Ollama sidecar", 760, 460, AWS_COMPUTE)
wk = p.aws("ecs", "Fargate: embedding<br>worker 1 to 6", 1000, 480, AWS_COMPUTE)
s3 = p.aws("s3", "S3 files<br>CORS, SSE", 520, 460, AWS_STORAGE)
sec = p.aws("secrets_manager", "Secrets Manager", 1240, 160, AWS_SEC)
cw = p.aws("cloudwatch_2", "CloudWatch alarms<br>5xx, Redis CPU,<br>failed embeddings", 1240, 330, AWS_MGMT)
ext = p.box("<b>Anthropic API</b><br>summaries", 1240, 660, 200, 60, EXT)
p.arrow(cust, waf, "HTTPS / WSS")
p.arrow(waf, alb, "")
p.arrow(alb, api, ":3100")
p.arrow(api, red, "")
p.arrow(api, rds, "", points=[(950, 237), (950, 357)])
p.arrow(api, ai, "summaries", dashed=True)
p.arrow(red, wk, "jobs", points=[(1100, 187), (1100, 507)])
p.arrow(wk, rds, "")
p.arrow(api, s3, "presign", dashed=True)
p.arrow(ai, ext, "", points=[(787, 690)])
pages.append(p)

# ---------- 4. Data flow ----------
p = Page("df", "4 Data flow", 1500, 700)
p.title("Data flow", "One message, from send to every screen and into search")
nodes = [("message:send<br>+ clientMsgId", EXT), ("membership check", OURS), ("transaction: seq + 1,<br>insert, mentions", DATA), ("Redis adapter<br>publish to ch:&lt;id&gt;", DATA), ("every instance emits<br>to its sockets", OURS),
         ("ack to sender<br>(same id on resend)", OURS), ("notifications<br>user:&lt;id&gt;", OURS), ("BullMQ embed job", DATA), ("worker: embedding<br>into pgvector", OURS), ("keyword + semantic<br>search (RRF)", OURS)]
ids = []
for i, (lbl, c) in enumerate(nodes):
    ids.append(p.box(lbl, 40 + (i % 5) * 285, 140 if i < 5 else 380, 200, 70, c))
for a, b, lbl in [(0, 1, ""), (1, 2, ""), (2, 3, "commit"), (3, 4, ""), (2, 5, ""), (2, 6, "@mention"), (5, 7, "after commit"), (7, 8, "retry x5"), (8, 9, "")]:
    p.arrow(ids[a], ids[b], lbl)
pages.append(p)

# ---------- 5. Sequence ----------
p = Page("seq", "5 Sequence: send, deliver, reconnect", 1600, 980)
p.title("Sequence: a message across instances, a lost ack, a reconnect (failure paths in red)", "")
cols = [("Sender (on API 1)", EXT), ("API 1", OURS), ("Postgres", DATA), ("Redis", DATA), ("API 2", OURS), ("Reader (on API 2)", EXT)]
xs = lifelines(p, cols, gap=250, height=860)
y = 160
for a, b, t, c in [
    (0, 1, "message:send {body, clientMsgId}", "#212529"),
    (1, 2, "BEGIN; channel.last_seq + 1; INSERT; COMMIT", "#212529"),
    (1, 3, "publish ch:{id} message:new", "#212529"),
    (3, 4, "deliver to subscribers", "#212529"),
    (4, 5, "message:new (seq 41)", "#212529"),
    (1, 0, "ack lost (network drop)", RED),
    (0, 1, "resend, same clientMsgId", "#212529"),
    (1, 2, "found by (user, clientMsgId)", "#212529"),
    (1, 0, "ack: same message, duplicate=true, no broadcast", "#212529"),
    (5, 4, "reader offline for a minute", RED),
    (5, 4, "reconnect, join ch", "#212529"),
    (5, 4, "GET messages?after_seq=41", "#212529"),
    (4, 2, "seq > 41 in order", "#212529"),
    (4, 5, "the missed messages, no gaps", "#212529"),
]:
    msg(p, xs, a, b, t, y, c)
    y += 52
pages.append(p)

# ---------- 6. Use cases ----------
p = Page("uc", "6 Use cases", 1300, 760)
p.title("Use cases", "")
p.group("Teamspace", 330, 90, 620, 630, OURS, dashed=False)
u1 = p.person("Team member", 120, 260)
u2 = p.person("Workspace owner", 1080, 330)
ucs = ["Chat in channels and threads", "See who is online and typing", "Move cards on the board", "Share a file", "Get notified of mentions and replies", "Search by words or meaning", "Summarize a long thread", "Create channels, invite people"]
uid = [p.add("ellipse;html=1;whiteSpace=wrap;fillColor=#E7F5FF;strokeColor=#1971C2;fontSize=11;", t, 470, 115 + i * 74, 300, 50) for i, t in enumerate(ucs)]
for a, i in [(u1, 0), (u1, 1), (u1, 2), (u1, 3), (u1, 4), (u1, 5), (u1, 6), (u2, 7)]:
    p.line(a, uid[i])
pages.append(p)

# ---------- 7. Modules ----------
p = Page("mod", "7 Modules", 1500, 720)
p.title("Modules", "NestJS API (api/src), Python AI (ai/teamspace_ai), React web (web/src)")
mods = [("auth", "argon2id, JWT, guard"), ("chat", "send (seq, idempotent), history,<br>threads, mentions, embed queue"), ("realtime", "gateway, Redis adapter bus,<br>presence (batched)"),
        ("boards", "fractional positions,<br>optimistic version check"), ("files + search", "presigned S3; full text,<br>pgvector, RRF"), ("ai (Python)", "embed, summarize, worker,<br>reconciler")]
for i, (n_, d) in enumerate(mods):
    p.box(f"<b>{n_}</b><br>{d}", 60 + (i % 3) * 460, 130 + (i // 3) * 140, 420, 90, OURS)
p.box("<b>scripts/smoke.mjs</b><br>24 end-to-end checks over 2 instances", 60, 450, 420, 70, INFRA)
p.box("<b>scripts/load.mjs</b><br>10,000 sockets, delivery latency", 520, 450, 420, 70, INFRA)
p.box("<b>scripts/search_eval.mjs</b><br>20 questions, 3 modes", 980, 450, 420, 70, INFRA)
pages.append(p)

# ---------- 8. ERD ----------
p = Page("erd", "8 ERD", 1700, 900)
p.title("ERD (PostgreSQL)", "Workspaces own channels and boards; messages carry a per-channel seq and a per-user client id")
us = p.table("users", ["id PK", "email UNIQUE", "name", "password_hash (argon2id)"], 60, 90, w=220)
mb = p.table("members", ["workspace_id + user_id PK", "role CHECK owner|member"], 380, 100, w=250)
ws_ = p.table("workspaces", ["id PK", "name", "slug UNIQUE"], 760, 90, w=240)
fl = p.table("files", ["id PK", "channel_id FK, message_id FK", "object_key UNIQUE", "size CHECK 1 B to 25 MB", "status pending|ready"], 160, 290, w=290)
ch = p.table("channels", ["id PK", "workspace_id FK", "name UNIQUE per workspace", "last_seq"], 600, 290, w=260)
bd = p.table("boards / board_columns", ["id PK", "workspace_id FK / board_id FK", "name, position"], 1000, 290, w=260)
cd = p.table("cards", ["id PK", "column_id FK", "position (fractional, COLLATE C)", "version (optimistic lock)"], 1360, 290, w=290)
ms = p.table("messages", ["id PK", "channel_id FK, seq UNIQUE together", "user_id FK, client_msg_id UNIQUE together", "parent_id FK (thread)", "body, reply_count", "tsv (generated, GIN)"], 565, 480, w=330)
nt = p.table("notifications", ["id PK", "user_id FK, message_id FK", "kind CHECK mention|reply", "read_at"], 160, 720, w=260)
su = p.table("thread_summaries", ["parent_id PK FK", "summary, message_count, model"], 600, 720, w=260)
em = p.table("message_embeddings", ["message_id PK FK", "embedding vector(1024) HNSW", "model"], 1000, 720, w=260)
p.arrow(mb, us, "n:1")
p.arrow(mb, ws_, "n:1")
p.arrow(ch, ws_, "n:1", points=[(730, 250), (880, 250)])
p.arrow(bd, ws_, "n:1", points=[(1130, 250), (880, 250)])
p.arrow(cd, bd, "n:1")
p.arrow(fl, ch, "n:1")
p.arrow(ms, ch, "n:1")
p.arrow(nt, ms, "n:1", points=[(290, 670), (730, 670)])
p.arrow(su, ms, "n:1")
p.arrow(em, ms, "n:1", points=[(1130, 670), (730, 670)])
pages.append(p)

# ---------- 9. State machines ----------
p = Page("sm", "9 State machines", 1500, 680)
p.title("A socket (top) and an embedding job (bottom)", "")
d0 = p.dot(40, 165)
cn = p.state("connecting<br>(token in handshake)", 90, 140, OURS, 170, 60)
on = p.state("connected: rooms user, ws", 330, 150)
jn = p.state("joined ch / board<br>(after membership check)", 560, 140, OURS, 190, 60)
dc = p.state("disconnected", 820, 150, RED)
cu = p.state("catch-up by seq", 820, 260)
p.arrow(d0, cn, "")
p.arrow(cn, on, "hello")
p.arrow(on, jn, "join")
p.arrow(jn, dc, "network drop", color=RED)
p.arrow(dc, cu, "reconnect")
p.arrow(cu, jn, "", dashed=True, points=[(655, 285)])
p.arrow(cn, dc, "bad token", color=RED, points=[(175, 110), (895, 110)])
e0 = p.dot(40, 465)
qd = p.state("queued (BullMQ)", 90, 450, DATA)
ac = p.state("active", 330, 450)
dn = p.state("embedded", 560, 400, DATA)
rt = p.state("retry 2 s x 2^n", 560, 510)
fl = p.state("failed (dead letter)", 820, 510, RED)
rc = p.state("re-queued by reconciler", 820, 400)
p.arrow(e0, qd, "")
p.arrow(qd, ac, "")
p.arrow(ac, dn, "ok")
p.arrow(ac, rt, "error", color=RED)
p.arrow(rt, ac, "", dashed=True, points=[(635, 600), (405, 600)])
p.arrow(rt, fl, "5th failure", color=RED)
p.arrow(rc, qd, "no embedding after 1 min", dashed=True, points=[(895, 380), (165, 380)])
pages.append(p)

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text('<mxfile host="generate_diagrams.py">' + "".join(pg.xml() for pg in pages) + "</mxfile>\n", encoding="utf-8")
print(f"{OUT}: {len(pages)} pages")
