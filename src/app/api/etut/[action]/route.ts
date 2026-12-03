import { runAction } from '@/server/etut/action';

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  return runAction(request, (await params).action);
}
