import axios from 'axios';
import * as cheerio from 'cheerio';

const MAX_CHARS = 20_000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/**
 * Fetch a URL and return either raw HTML or extracted text.
 * Truncates response to {@link MAX_CHARS} characters.
 *
 * @param {{ url: string, mode?: 'html' | 'text' }} args
 * @returns {Promise<object>}
 */
export async function fetchUrl({ url, mode = 'text' }) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    return { error: 'url must be an http(s) string' };
  }
  if (mode !== 'html' && mode !== 'text') {
    return { error: 'mode must be "html" or "text"' };
  }
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*' },
      timeout: 15_000,
      maxRedirects: 5,
      responseType: 'text',
      transformResponse: [(d) => d],
    });
    const html = String(res.data ?? '');
    let body;
    if (mode === 'html') {
      body = html;
    } else {
      const $ = cheerio.load(html);
      $('script, style, noscript, svg, iframe').remove();
      body = $('body').text().replace(/\s+/g, ' ').trim();
    }
    const truncated = body.length > MAX_CHARS;
    return {
      ok: true,
      url,
      mode,
      status: res.status,
      truncated,
      content: truncated ? body.slice(0, MAX_CHARS) : body,
    };
  } catch (err) {
    return { error: `fetch failed: ${err.message}` };
  }
}
