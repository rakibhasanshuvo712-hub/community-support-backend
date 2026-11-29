import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildApp } from '../src/app.js';
import { assertNoSensitiveFinancialData, sanitizeText } from '../src/lib/security.js';
import { AppError } from '../src/lib/errors.js';
import { createPostSchema, listPostsQuerySchema } from '../src/schemas/posts.schema.js';

vi.mock('../src/lib/mongo.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/mongo.js')>();
  const mockCursor = () => ({
    sort: () => mockCursor(),
    limit: () => mockCursor(),
    skip: () => mockCursor(),
    toArray: vi.fn().mockResolvedValue([]),
  });
  const mockCollection = () => ({
    find: () => mockCursor(),
    findOne: vi.fn().mockResolvedValue(null),
    findOneAndUpdate: vi.fn().mockResolvedValue(null),
    insertOne: vi.fn().mockResolvedValue({ acknowledged: true }),
    insertMany: vi.fn().mockResolvedValue({ acknowledged: true }),
    updateOne: vi.fn().mockResolvedValue({ acknowledged: true }),
    updateMany: vi.fn().mockResolvedValue({ acknowledged: true }),
    deleteOne: vi.fn().mockResolvedValue({ acknowledged: true }),
    deleteMany: vi.fn().mockResolvedValue({ acknowledged: true }),
    countDocuments: vi.fn().mockResolvedValue(0),
    createIndex: vi.fn().mockResolvedValue('ok'),
  });
  const mockDb = {
    collection: vi.fn().mockImplementation(() => mockCollection()),
    command: vi.fn().mockResolvedValue({ ok: 1 }),
  };
  return {
    ...actual,
    getDb: vi.fn().mockResolvedValue(mockDb),
  };
});

describe('Security & Validation Helpers', () => {
  it('blocks sensitive financial data such as CVV, PIN, OTP, and card numbers', () => {
    expect(() => assertNoSensitiveFinancialData('Here is my CVV 123')).toThrow(AppError);
    expect(() => assertNoSensitiveFinancialData('My ATM PIN is 4455')).toThrow(AppError);
    expect(() => assertNoSensitiveFinancialData('Share OTP 998811')).toThrow(AppError);
    expect(() => assertNoSensitiveFinancialData('Card 4532 1234 5678 9012')).toThrow(AppError);
    expect(() => assertNoSensitiveFinancialData('Please meet at Dhanmondi 27 at 5pm')).not.toThrow();
  });

  it('sanitizes angle brackets from user text', () => {
    expect(sanitizeText('  <script>alert(1)</script>Hello  ')).toBe('scriptalert(1)/scriptHello');
  });
});

describe('API Endpoints & Authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/v1/health returns 200 ok with mongodb provider', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.provider).toBe('mongodb');
  });

  it('GET /api/v1/categories returns default categories', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/categories' });
    expect(res.statusCode).toBe(200);
    expect(res.json().categories.length).toBe(11);
  });

  it('GET /docs/json returns OpenAPI specification', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(res.statusCode).toBe(200);
    expect(res.json().openapi).toBeDefined();
  });

  it('rejects unauthenticated access to protected routes', async () => {
    const app = await buildApp();
    const protectedRequests = [
      { method: 'GET' as const, url: '/api/v1/auth/me' },
      { method: 'POST' as const, url: '/api/v1/posts', payload: {} },
      { method: 'GET' as const, url: '/api/v1/claims/mine' },
      { method: 'GET' as const, url: '/api/v1/contributions/mine' },
      { method: 'GET' as const, url: '/api/v1/conversations' },
      { method: 'GET' as const, url: '/api/v1/notifications' },
      { method: 'GET' as const, url: '/api/v1/admin/stats' },
    ];

    for (const req of protectedRequests) {
      const res = await app.inject(req);
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    }
  });

  it('validates login payload with Zod', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'not-an-email', password: '' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });
});

describe('Exchange Section Validation & Contracts', () => {
  it('accepts exchange_offer and exchange_request with exchange_for', () => {
    const offer = createPostSchema.parse({
      post_type: 'exchange_offer',
      donation_type: 'item',
      category_id: 'books',
      title: 'HSC Physics Books for Exchange',
      description: 'Clean set of HSC Physics 1st and 2nd paper books available for swap.',
      exchange_for: 'HSC Chemistry 2nd paper or study lamp',
      location_city: 'Dhaka',
    });
    expect(offer.post_type).toBe('exchange_offer');
    expect(offer.exchange_for).toBe('HSC Chemistry 2nd paper or study lamp');

    const req = createPostSchema.parse({
      post_type: 'exchange_request',
      donation_type: 'item',
      category_id: 'electronics',
      title: 'Need Scientific Calculator, Can Exchange Desk Lamp',
      description: 'Looking for a Casio fx-991EX calculator for university exams.',
      exchange_for: 'Rechargeable LED desk lamp',
      location_city: 'Chattogram',
    });
    expect(req.post_type).toBe('exchange_request');
  });

  it('supports separating donation and exchange sections in list query', () => {
    const qDonation = listPostsQuerySchema.parse({ section: 'donation' });
    const qExchange = listPostsQuerySchema.parse({ section: 'exchange', post_type: 'exchange' });
    expect(qDonation.section).toBe('donation');
    expect(qExchange.section).toBe('exchange');
    expect(qExchange.post_type).toBe('exchange');
  });
});
