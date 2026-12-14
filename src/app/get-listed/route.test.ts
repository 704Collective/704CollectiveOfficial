import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('GET /get-listed', () => {
  it('temporarily redirects to the business membership application', () => {
    const res = GET(new Request('https://704collective.com/get-listed'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://704collective.com/apply/business');
  });

  it('stays on the host it was requested from and drops the query string', () => {
    const res = GET(new Request('http://localhost:3001/get-listed?paid=1&session_id=cs_test_123'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3001/apply/business');
  });
});
