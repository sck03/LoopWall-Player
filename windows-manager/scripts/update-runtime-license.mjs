import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = 'https://developer.microsoft.com/microsoft-edge/api/eula/webview2?locale=en-us&fixed=true';
const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`Microsoft EULA endpoint returned ${response.status}`);
const data = await response.json();
if (!data.fixedHtml?.includes('MICROSOFT EDGE WEBVIEW2 RUNTIME (FIXED VERSION)')) throw new Error('Unexpected Microsoft license response');
const folder = path.join(root, 'licenses', 'runtime');
await fs.mkdir(folder, { recursive: true });
const html = '<!DOCTYPE html>\n<html lang="en"><meta charset="utf-8"><title>Microsoft WebView2 Fixed Runtime License</title><body>\n' + data.fixedHtml + '\n</body></html>\n';
const text = data.fixedHtml.replace(/<\/(?:p|div|h[1-6]|li)>/gi, '\n\n').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").split('\n').map(line => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
await fs.writeFile(path.join(folder, 'Microsoft-WebView2-Fixed-Runtime-License.html'), html);
await fs.writeFile(path.join(folder, 'Microsoft-WebView2-Fixed-Runtime-License.txt'), text);
await fs.writeFile(path.join(folder, 'MICROSOFT-SOURCE.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), source: url, responseField: 'fixedHtml', version: '159.0.4402.78', originalHtmlSha256: createHash('sha256').update(data.fixedHtml).digest('hex'), note: 'HTML body preserved verbatim from the license popup used by Microsoft\'s official Fixed Version Runtime download page. Text file is a convenience conversion; HTML is authoritative.' }, null, 2) + '\n');
console.log(`Saved official Fixed Runtime terms (${data.fixedHtml.length} characters) to licenses/runtime.`);
