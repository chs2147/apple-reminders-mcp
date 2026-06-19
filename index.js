#!/usr/bin/env node

const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} = require("@modelcontextprotocol/sdk/types.js");
const { spawnSync } = require("child_process");
const path = require("path");

const HELPER = path.join(__dirname, "reminders_helper");

function runHelper(args) {
  const result = spawnSync(HELPER, args, { encoding: "utf8", timeout: 30000 });
  if (result.error) throw new Error(`실행 오류: ${result.error.message}`);
  if (result.status !== 0) {
    const msg = (result.stderr || "").trim();
    throw new Error(msg.startsWith("ERROR:") ? msg.replace("ERROR:", "") : msg || "helper 실패");
  }
  return (result.stdout || "").trim();
}

function parseLines(raw) {
  return raw ? raw.split("\n").filter((l) => l.trim()) : [];
}

function getLists() {
  const raw = runHelper(["lists"]);
  return parseLines(raw).map((line) => {
    const [name, total, incomplete, completed] = line.split("\t");
    return {
      name,
      total: parseInt(total || "0", 10),
      incomplete: parseInt(incomplete || "0", 10),
      completed: parseInt(completed || "0", 10),
    };
  });
}

function getReminders(listName, filter) {
  const args = ["get", listName || "__ALL__", filter || "incomplete"];
  const raw = runHelper(args);
  return parseLines(raw).map((line) => {
    const [list, name, completed, due_date, notes, priority, completed_date] = line.split("\t");
    return {
      list: list || "",
      name: name || "",
      completed: completed === "true",
      due_date: due_date || null,
      notes: notes || null,
      priority: priority || null,
      completed_date: completed_date || null,
    };
  });
}

function searchReminders(keyword) {
  const raw = runHelper(["search", keyword]);
  return parseLines(raw).map((line) => {
    const [list, name, completed, due_date, notes, priority, completed_date] = line.split("\t");
    return {
      list: list || "",
      name: name || "",
      completed: completed === "true",
      due_date: due_date || null,
      notes: notes || null,
      priority: priority || null,
      completed_date: completed_date || null,
    };
  });
}

function formatItem(item) {
  const lines = [];
  const status = item.completed ? "✅" : "⬜";
  const priority = item.priority ? ` [${item.priority}]` : "";
  lines.push(`${status} ${item.name}${priority}`);
  if (item.list) lines.push(`   목록: ${item.list}`);
  if (item.due_date) lines.push(`   마감일: ${item.due_date}`);
  if (item.notes) lines.push(`   메모: ${item.notes}`);
  if (item.completed && item.completed_date) lines.push(`   완료일: ${item.completed_date}`);
  return lines.join("\n");
}

const server = new Server(
  { name: "apple-reminders", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "list_reminder_lists",
      description: "Apple 리마인더의 모든 목록과 각 목록의 항목 수를 반환합니다.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "get_reminders",
      description:
        "리마인더 목록(또는 전체)에서 할일 항목을 가져옵니다. filter로 미완료/완료/전체를 선택합니다.",
      inputSchema: {
        type: "object",
        properties: {
          list_name: {
            type: "string",
            description: "가져올 목록 이름. 생략하면 모든 목록에서 가져옵니다.",
          },
          filter: {
            type: "string",
            enum: ["incomplete", "completed", "all"],
            description: "incomplete(미완료, 기본값) / completed(완료) / all(전체)",
          },
        },
      },
    },
    {
      name: "search_reminders",
      description: "모든 리마인더에서 키워드로 검색합니다 (제목 및 메모 포함).",
      inputSchema: {
        type: "object",
        properties: {
          keyword: {
            type: "string",
            description: "검색할 키워드",
          },
        },
        required: ["keyword"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "list_reminder_lists") {
      const lists = getLists();
      if (!lists.length) {
        return { content: [{ type: "text", text: "리마인더 목록이 없습니다." }] };
      }
      const lines = ["# Apple 리마인더 목록\n"];
      for (const l of lists) {
        lines.push(
          `📋 **${l.name}** — 전체 ${l.total}개 (미완료 ${l.incomplete}개, 완료 ${l.completed}개)`
        );
      }
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }

    if (name === "get_reminders") {
      const listName = args?.list_name || null;
      const filter = args?.filter || "incomplete";
      const items = getReminders(listName, filter);

      const filterLabel = { completed: "완료된", all: "전체", incomplete: "미완료" }[filter];
      const scope = listName ? `"${listName}"` : "전체 목록";
      const header = `# ${scope} — ${filterLabel} 리마인더 (${items.length}개)\n`;

      if (!items.length) {
        return { content: [{ type: "text", text: `${header}\n해당하는 항목이 없습니다.` }] };
      }

      const grouped = {};
      for (const item of items) {
        if (!grouped[item.list]) grouped[item.list] = [];
        grouped[item.list].push(item);
      }

      const lines = [header];
      for (const [group, groupItems] of Object.entries(grouped)) {
        if (!listName) lines.push(`\n## 📋 ${group}\n`);
        for (const item of groupItems) {
          lines.push(formatItem(item));
          lines.push("");
        }
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }

    if (name === "search_reminders") {
      const keyword = args?.keyword;
      if (!keyword) throw new Error("keyword는 필수입니다.");
      const items = searchReminders(keyword);

      const header = `# 검색: "${keyword}" — ${items.length}개 결과\n`;
      if (!items.length) {
        return { content: [{ type: "text", text: `${header}\n일치하는 리마인더가 없습니다.` }] };
      }

      const lines = [header];
      for (const item of items) {
        lines.push(formatItem(item));
        lines.push("");
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }

    throw new Error(`알 수 없는 도구: ${name}`);
  } catch (err) {
    return { content: [{ type: "text", text: `오류: ${err.message}` }], isError: true };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`MCP 서버 시작 실패: ${err.message}\n`);
  process.exit(1);
});
