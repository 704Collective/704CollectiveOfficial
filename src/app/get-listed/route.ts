import { NextResponse } from 'next/server';
import { BUSINESS_APPLICATION_PATH } from '@/lib/network/hubs';

/**
 * /get-listed is parked. The seat pitch and its application form are gone;
 * the URL stays so old links never 404, and sends everyone to the business
 * membership application instead.
 *
 * Temporary (307) on purpose: the page may come back. The query string is
 * dropped, nothing on the application reads it.
 */
export function GET(request: Request) {
  return NextResponse.redirect(new URL(BUSINESS_APPLICATION_PATH, request.url), 307);
}
