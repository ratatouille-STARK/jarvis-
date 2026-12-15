import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

export interface DiscoveredMcpTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^fc00:|^fe80:|^fd/i.test(h)) return true;
  return false;
}

export function validateSafeRemoteMcpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    throw new Error('Servidores MCP remotos devem usar protocolo https:// seguro.');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(
      'Endereços locais ou privados devem ser conectados como MCP Local (stdio) via Agente PC.'
    );
  }
  return parsed;
}

async function withRemoteMcpClient<T>(
  rawUrl: string,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const url = validateSafeRemoteMcpUrl(rawUrl);
  const client = new Client({
    name: 'jarvis-command-hub',
    version: '3.0.0',
  });

  const timeoutPromise = new Promise<never>((_resolve, reject) =>
    setTimeout(() => reject(new Error('Tempo limite excedido ao conectar ao servidor MCP remoto.')), 10000)
  );

  const connectAndRun = async (): Promise<T> => {
    try {
      const transport = new StreamableHTTPClientTransport(url);
      await client.connect(transport);
      return await fn(client);
    } catch {
      const sseTransport = new SSEClientTransport(url);
      await client.connect(sseTransport);
      return await fn(client);
    } finally {
      try {
        await client.close();
      } catch {
        // Ignora erro ao encerrar transporte
      }
    }
  };

  return Promise.race([connectAndRun(), timeoutPromise]);
}

export async function discoverRemoteMcpTools(rawUrl: string): Promise<DiscoveredMcpTool[]> {
  return withRemoteMcpClient(rawUrl, async (client) => {
    const result = await client.listTools();
    const tools = Array.isArray(result.tools) ? result.tools : [];
    return tools.slice(0, 60).map((t) => ({
      name: String(t.name),
      description: String(t.description || 'Ferramenta MCP externa.'),
      inputSchema: (t.inputSchema || undefined) as Record<string, unknown> | undefined,
    }));
  });
}

export async function executeRemoteMcpTool(
  rawUrl: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<string> {
  return withRemoteMcpClient(rawUrl, async (client) => {
    const result = await client.callTool({
      name: toolName,
      arguments: args,
    });
    const content = Array.isArray(result.content) ? result.content : [];
    const lines: string[] = [];
    for (const item of content) {
      if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
        lines.push(item.text);
      } else {
        lines.push(JSON.stringify(item));
      }
    }
    return lines.join('\n').trim() || JSON.stringify(result);
  });
}
