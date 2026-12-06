import { describe, expect, it } from 'vitest';
import app from '../src/index';
import { validateAiProxyUrl } from '../src/domains/ai/routes';

describe('AI proxy & repair attachment routes', () => {
  it('validateAiProxyUrl accepts public HTTPS URLs and blocks private/non-HTTPS URLs', () => {
    expect(validateAiProxyUrl('https://api.openai.com/v1/chat/completions').hostname).toBe(
      'api.openai.com',
    );
    expect(() => validateAiProxyUrl('http://api.openai.com/v1/chat/completions')).toThrow();
    expect(() => validateAiProxyUrl('https://127.0.0.1:8080/v1')).toThrow();
    expect(() => validateAiProxyUrl('https://localhost/v1')).toThrow();
    expect(() => validateAiProxyUrl('https://192.168.1.1/v1')).toThrow();
    expect(() => validateAiProxyUrl('https://10.0.0.1/v1')).toThrow();
    expect(() => validateAiProxyUrl('https://169.254.169.254/latest/meta-data')).toThrow();
  });

  it('requires session for /api/ai/proxy and /api/campus/repair/attachments', async () => {
    const aiRes = await app.request('/api/ai/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://api.openai.com/v1/models' }),
    });
    expect(aiRes.status).toBe(401);

    const repairRes = await app.request('/api/campus/repair/attachments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(repairRes.status).toBe(401);
  });
});
