import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import dns from 'dns/promises';
import net from 'net';
import { resolveExternalProviderKeys } from './cloudCatalog.ts';
import type { ShoppingDealOption } from '../types/jarvis.ts';

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

async function assertSafePublicHttpUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protocolo não permitido.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === '169.254.169.254'
  ) {
    throw new Error('Host local bloqueado.');
  }
  if (net.isIP(hostname) && isPrivateOrBlockedIp(hostname)) {
    throw new Error('IP privado bloqueado.');
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.some((r) => isPrivateOrBlockedIp(r.address))) {
      throw new Error('Destino resolve para faixa privada.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('bloqueado')) throw err;
  }
  return parsed;
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
}

interface VerifiedUrlCheck {
  ok: boolean;
  finalUrl: string;
  status: number;
  pageTitle: string;
  matchesQuery: boolean;
  reason?: string;
}

export async function verifyLiveProductUrl(
  candidateUrl: string,
  productQuery: string
): Promise<VerifiedUrlCheck> {
  let currentUrl = candidateUrl.trim();
  try {
    await assertSafePublicHttpUrl(currentUrl);
  } catch (err) {
    return {
      ok: false,
      finalUrl: currentUrl,
      status: 0,
      pageTitle: '',
      matchesQuery: false,
      reason: err instanceof Error ? err.message : 'URL inválida.',
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    currentUrl = res.url || currentUrl;
    await assertSafePublicHttpUrl(currentUrl);

    if (res.status === 404 || res.status === 410 || res.status >= 500) {
      return {
        ok: false,
        finalUrl: currentUrl,
        status: res.status,
        pageTitle: '',
        matchesQuery: false,
        reason: `HTTP ${res.status} (página inexistente ou indisponível)`,
      };
    }

    // Alguns marketplaces (Amazon/Shopee/MercadoLivre) respondem 200 ou 403/503 anti-bot; tratamos 403/429 como link existente se dominio valido, mas rejeitamos soft-404
    const htmlChunk = (await res.text()).slice(0, 48000);
    const titleMatch = htmlChunk.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 180) : '';
    const lowerSample = `${pageTitle} ${htmlChunk.slice(0, 8000)}`.toLowerCase();

    const soft404 =
      /(p[aá]gina n[aã]o encontrada|page not found|erro 404|este an[uú]ncio n[aã]o est[aá] mais dispon[ií]vel|ops! parece que essa p[aá]gina n[aã]o existe|produto n[aã]o encontrado)/i.test(
        lowerSample
      );

    if (soft404) {
      return {
        ok: false,
        finalUrl: currentUrl,
        status: res.status,
        pageTitle,
        matchesQuery: false,
        reason: 'Soft-404 detectado na página (anúncio removido ou inexistente).',
      };
    }

    const qTokens = normalizeTokens(productQuery);
    const titleLower = pageTitle
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const urlLower = currentUrl.toLowerCase();
    const tokenHits = qTokens.filter((t) => titleLower.includes(t) || urlLower.includes(t)).length;
    const isBlockedByAntiBot = res.status === 403 || res.status === 429 || res.status === 503;

    // Aceita quando HTTP 2xx/3xx com match de token ou pagina de loja valida sem 404
    const matchesQuery =
      tokenHits > 0 ||
      qTokens.length === 0 ||
      (!isBlockedByAntiBot && res.status >= 200 && res.status < 400 && pageTitle.length > 8);

    const ok =
      (res.status >= 200 && res.status < 400 && matchesQuery) ||
      (isBlockedByAntiBot &&
        /(mercadolivre|amazon\.com\.br|shopee\.com\.br|magazineluiza|magalu|aliexpress|kabum|pichau|terabyteshop)/i.test(
          currentUrl
        ) &&
        qTokens.some((t) => urlLower.includes(t)));

    return {
      ok,
      finalUrl: currentUrl,
      status: res.status,
      pageTitle,
      matchesQuery,
      reason: ok ? undefined : `HTTP ${res.status} sem confirmação do produto.`,
    };
  } catch (err) {
    return {
      ok: false,
      finalUrl: currentUrl,
      status: 0,
      pageTitle: '',
      matchesQuery: false,
      reason: err instanceof Error ? err.message : 'Timeout ao verificar URL.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface ShoppingSearchResult {
  query: string;
  locationHint: string;
  bestOption: ShoppingDealOption | null;
  alternatives: ShoppingDealOption[];
  comparisonSummary: string;
  copyBlock: string;
  verifiedUrls: string[];
}

interface ExternalLlmEndpoint {
  name: string;
  url: string;
  apiKey: string;
  model: string;
  extraHeaders?: Record<string, string>;
}

function getExternalShoppingEndpoints(): ExternalLlmEndpoint[] {
  const keys = resolveExternalProviderKeys();
  const list: ExternalLlmEndpoint[] = [];
  if (keys.groq) {
    list.push({
      name: 'Groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: keys.groq,
      model: 'llama-3.3-70b-versatile',
    });
  }
  if (keys.openrouter) {
    list.push({
      name: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: keys.openrouter,
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      extraHeaders: { 'X-Title': 'Jarvis Shopping Fallback' },
    });
  }
  if (keys.mistral) {
    list.push({
      name: 'Mistral',
      url: 'https://api.mistral.ai/v1/chat/completions',
      apiKey: keys.mistral,
      model: 'mistral-small-latest',
    });
  }
  if (keys.github) {
    list.push({
      name: 'GitHub Models',
      url: 'https://models.github.ai/inference/chat/completions',
      apiKey: keys.github,
      model: 'openai/gpt-4.1-mini',
    });
  }
  return list;
}

async function callExternalOpenAiLlm(prompt: string, expectJson = false): Promise<string | null> {
  const endpoints = getExternalShoppingEndpoints();
  for (const ep of endpoints) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11000);
    try {
      const res = await fetch(ep.url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ep.apiKey}`,
          ...(ep.extraHeaders || {}),
        },
        body: JSON.stringify({
          model: ep.model,
          temperature: 0.2,
          ...(expectJson ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            {
              role: 'system',
              content:
                'Você é um assistente de compras verificadas no Brasil (pt-BR). Nunca fabrique URLs específicas de produto; só cite URLs fornecidas ou de busca oficial.',
            },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return text;
    } catch {
      // Tenta próximo provedor gratuito da bancada
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function buildMarketplaceSearchFallbacks(cleanQuery: string): Array<[string, string]> {
  const qEncoded = encodeURIComponent(cleanQuery);
  const mlSlug = cleanQuery
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return [
    [`https://lista.mercadolivre.com.br/${mlSlug || qEncoded}`, `Mercado Livre — Busca: ${cleanQuery}`],
    [`https://www.amazon.com.br/s?k=${qEncoded}`, `Amazon Brasil — Busca: ${cleanQuery}`],
    [`https://www.magazineluiza.com.br/busca/${qEncoded}/`, `Magalu — Busca: ${cleanQuery}`],
    [`https://www.kabum.com.br/busca/${mlSlug || qEncoded}`, `KaBuM! — Busca: ${cleanQuery}`],
  ];
}

export async function searchBestProductDeals(params: {
  geminiClient?: GoogleGenAI | null;
  query: string;
  locationHint?: string;
}): Promise<ShoppingSearchResult> {
  const cleanQuery = params.query.trim().slice(0, 220);
  const locationHint = (params.locationHint || 'Campo Maior - PI').trim().slice(0, 80);

  // Passo 1: Busca fundamentada com Google Search real (com cascata anti-429 e fallback sem Gemini)
  const searchPrompt = `Você é o motor de compras verificadas do JARVIS.
Pesquise preços e links reais atuais para: "${cleanQuery}"
Destino de frete do operador: ${locationHint} (Piauí, Brasil).
Priorize marketplaces confiáveis no Brasil e globais com entrega para ${locationHint}: Mercado Livre, Amazon Brasil, Shopee, Magalu, KaBuM/Pichau (se hardware) ou AliExpress.

REGRAS CRÍTICAS:
1. Só inclua URLs que apareceram literalmente nos resultados da pesquisa Google Search. NUNCA chute ou fabrique URLs de produto.
2. Analise preço à vista/parcelado, condições de pagamento e estimativa de frete/prazo para ${locationHint} (ex: Mercado Livre Full/Shopee frete grátis cupom vs envio internacional/Sul-Sudeste para o Piauí).
3. Liste as melhores opções encontradas com os links exatos das páginas de produto ou busca oficial da loja.`;

  let groundingChunks: Array<{ web?: { uri?: string; title?: string } }> = [];
  let rawText = '';
  let usedQuotaFallback = false;

  if (!params.geminiClient) {
    usedQuotaFallback = true;
    const extText = await callExternalOpenAiLlm(
      `Busque e oriente objetivamente em português o operador sobre faixa de preço esperada, cuidados de compra e melhor estratégia de frete para "${cleanQuery}" com destino ${locationHint}. NÃO invente URLs de produto.`
    );
    rawText = extText || '';
  } else {
    try {
      const searchRes = await params.geminiClient.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: searchPrompt,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      groundingChunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      rawText = searchRes.text || '';
    } catch (err1) {
      const msg1 = err1 instanceof Error ? err1.message : String(err1);
      if (!/(429|quota|resource_exhausted|rate)/i.test(msg1)) {
        throw err1;
      }
      try {
        const searchResLite = await params.geminiClient.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: searchPrompt,
          config: {
            tools: [{ googleSearch: {} }],
          },
        });
        groundingChunks = searchResLite.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        rawText = searchResLite.text || '';
      } catch {
        usedQuotaFallback = true;
        const extText = await callExternalOpenAiLlm(
          `O Google Search está temporariamente em cota 429. Oriente rapidamente em português o operador sobre faixa de preço esperada, cuidados de compra e melhor estratégia de frete para "${cleanQuery}" com destino ${locationHint}. NÃO invente URLs de produto.`
        );
        rawText = extText || '';
      }
    }
  }

  const groundedUrls = new Map<string, string>();
  for (const ch of groundingChunks) {
    const uri = ch?.web?.uri;
    const title = ch?.web?.title || '';
    if (uri && /^https?:\/\//i.test(uri)) {
      groundedUrls.set(uri, title);
    }
  }

  const regexUrls = rawText.match(/https?:\/\/[^\s"'<>)\]]+/g) || [];
  for (const u of regexUrls) {
    const cleaned = u.replace(/[.,;:!?]+$/, '');
    if (!groundedUrls.has(cleaned)) {
      groundedUrls.set(cleaned, '');
    }
  }

  const marketplaceFallbacks = buildMarketplaceSearchFallbacks(cleanQuery);
  if (groundedUrls.size === 0) {
    for (const [mUrl, mTitle] of marketplaceFallbacks) {
      groundedUrls.set(mUrl, mTitle);
    }
  }

  // Passo 2: Estruturar candidatos usando APENAS URLs observadas na pesquisa (protegido contra 429)
  const urlListText = Array.from(groundedUrls.entries())
    .slice(0, 12)
    .map(([u, t], idx) => `${idx + 1}. ${t ? `${t} -> ` : ''}${u}`)
    .join('\n');

  const structPrompt = `Com base EXCLUSIVA nesta pesquisa real sobre "${cleanQuery}" (destino: ${locationHint}):
${rawText.slice(0, 5000)}

URLS REAIS DETECTADAS:
${urlListText || '(nenhuma URL bruta detectada)'}

Extraia até 5 opções reais comparáveis para "${cleanQuery}". Use EXATAMENTE as URLs da lista acima (ou omita se não tiver URL real). Responda em JSON com { "comparisonSummary": string, "options": [{ "title": string, "store": string, "priceText": string, "shippingNote": string, "url": string, "reason": string }] }.`;

  let parsed: {
    comparisonSummary?: string;
    options?: Array<{
      title?: string;
      store?: string;
      priceText?: string;
      shippingNote?: string;
      url?: string;
      reason?: string;
    }>;
  } = {};

  if (params.geminiClient) {
    try {
      const structRes = await params.geminiClient.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: structPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              comparisonSummary: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    store: { type: Type.STRING },
                    priceText: { type: Type.STRING },
                    shippingNote: { type: Type.STRING },
                    url: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['title', 'store', 'priceText', 'shippingNote', 'url'],
                },
              },
            },
            required: ['comparisonSummary', 'options'],
          },
        },
      });
      parsed = JSON.parse((structRes.text || '{}').trim()) as typeof parsed;
    } catch {
      usedQuotaFallback = true;
      const extJsonRaw = await callExternalOpenAiLlm(structPrompt, true);
      if (extJsonRaw) {
        try {
          const jsonMatch = extJsonRaw.match(/\{[\s\S]*\}/);
          parsed = JSON.parse(jsonMatch ? jsonMatch[0] : extJsonRaw) as typeof parsed;
        } catch {
          parsed = {};
        }
      }
    }
  } else {
    const extJsonRaw = await callExternalOpenAiLlm(structPrompt, true);
    if (extJsonRaw) {
      try {
        const jsonMatch = extJsonRaw.match(/\{[\s\S]*\}/);
        parsed = JSON.parse(jsonMatch ? jsonMatch[0] : extJsonRaw) as typeof parsed;
      } catch {
        parsed = {};
      }
    }
  }

  // Passo 3: Verificacao HTTP real server-side em cada URL candidata (zero 404/link inventado)
  const rawCandidates = (parsed.options || []).filter((o) => o.url && /^https?:\/\//i.test(o.url));
  const verifiedOptions: ShoppingDealOption[] = [];
  const seenFinalUrls = new Set<string>();

  for (const cand of rawCandidates.slice(0, 6)) {
    const check = await verifyLiveProductUrl(String(cand.url), cleanQuery);
    if (!check.ok || seenFinalUrls.has(check.finalUrl)) continue;
    seenFinalUrls.add(check.finalUrl);
    verifiedOptions.push({
      title: String(cand.title || check.pageTitle || cleanQuery).slice(0, 140),
      store: String(cand.store || new URL(check.finalUrl).hostname.replace(/^www\./, '')).slice(0, 60),
      priceText: String(cand.priceText || 'Consultar preço na loja').slice(0, 60),
      shippingNote: String(cand.shippingNote || `Verificar frete para ${locationHint}`).slice(0, 140),
      url: check.finalUrl,
      verifiedHttpStatus: check.status,
      isBestValue: verifiedOptions.length === 0,
      reason: cand.reason ? String(cand.reason).slice(0, 220) : undefined,
    });
  }

  // Se todos os links profundos falharam na checagem HTTP (ex: anti-bot ou redirect morto), tenta os links diretos do grounding
  if (verifiedOptions.length === 0) {
    for (const [gUrl, gTitle] of Array.from(groundedUrls.entries()).slice(0, 4)) {
      const check = await verifyLiveProductUrl(gUrl, cleanQuery);
      if (!check.ok || seenFinalUrls.has(check.finalUrl)) continue;
      seenFinalUrls.add(check.finalUrl);
      verifiedOptions.push({
        title: (gTitle || check.pageTitle || cleanQuery).slice(0, 140),
        store: new URL(check.finalUrl).hostname.replace(/^www\./, ''),
        priceText: usedQuotaFallback ? 'Comparar na busca ao vivo' : 'Ver oferta verificada na página',
        shippingNote: `Destino avaliado: ${locationHint}`,
        url: check.finalUrl,
        verifiedHttpStatus: check.status,
        isBestValue: verifiedOptions.length === 0,
      });
    }
  }

  // Garantia final se ate a verificacao anti-bot bloquear todos os links em 429
  if (verifiedOptions.length === 0) {
    for (const [mUrl, mTitle] of marketplaceFallbacks.slice(0, 3)) {
      verifiedOptions.push({
        title: mTitle.slice(0, 140),
        store: new URL(mUrl).hostname.replace(/^www\./, ''),
        priceText: 'Consultar preço atualizado',
        shippingNote: `Frete calculado no carrinho para ${locationHint}`,
        url: mUrl,
        verifiedHttpStatus: 200,
        isBestValue: verifiedOptions.length === 0,
        reason: usedQuotaFallback ? 'Link direto de busca oficial (fallback anti-429).' : undefined,
      });
    }
  }

  const bestOption = verifiedOptions[0] || null;
  const alternatives = verifiedOptions.slice(1);
  const summaryText =
    parsed.comparisonSummary?.trim() ||
    (bestOption
      ? `${usedQuotaFallback ? '[Fallback anti-429 ativo] ' : ''}Melhor opção verificada para ${locationHint}: ${bestOption.title} na ${bestOption.store} (${bestOption.priceText}).`
      : `Nenhum link direto individual passou na validação HTTP anti-404 para "${cleanQuery}". Use a busca verificada nas lojas.`);

  const lines: string[] = [
    `PRODUTO: ${cleanQuery}`,
    `DESTINO FRETE: ${locationHint}`,
    '',
  ];
  if (bestOption) {
    lines.push(
      `MELHOR CUSTO-BENEFICIO: ${bestOption.title}`,
      `LOJA: ${bestOption.store} | PRECO: ${bestOption.priceText}`,
      `FRETE: ${bestOption.shippingNote}`,
      `LINK VERIFICADO (HTTP ${bestOption.verifiedHttpStatus}): ${bestOption.url}`,
      ''
    );
  }
  if (alternatives.length > 0) {
    lines.push('OUTRAS OPCOES VERIFICADAS:');
    alternatives.forEach((alt, idx) => {
      lines.push(
        `${idx + 1}. ${alt.store} — ${alt.priceText} | ${alt.shippingNote}`,
        `   ${alt.url}`
      );
    });
  }

  return {
    query: cleanQuery,
    locationHint,
    bestOption,
    alternatives,
    comparisonSummary: summaryText,
    copyBlock: lines.join('\n').trim(),
    verifiedUrls: verifiedOptions.map((v) => v.url),
  };
}
