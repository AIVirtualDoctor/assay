// stdio transport: stdout belongs to the protocol, so diagnostics go to stderr.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAssayMcpServer } from "./tools.ts";

const apiUrl = process.env.ASSAY_API_URL ?? "http://127.0.0.1:8791";
await createAssayMcpServer({ apiUrl }).connect(new StdioServerTransport());
console.error(`Assay MCP server ready (API: ${apiUrl})`);
