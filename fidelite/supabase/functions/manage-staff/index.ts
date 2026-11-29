// Edge Function "manage-staff": lets the OWNER create staff accounts, set a new password, or delete an account.
// The secret (service_role) key never leaves Supabase: it is injected here automatically as an env variable.
// Deploy:  supabase functions deploy manage-staff --no-verify-jwt   (the caller's token is checked below instead)
// Optional secret: ALLOWED_ORIGINS="https://fidelite-client.vercel.app,https://carte.client.ma"
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const ALLOWED = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function cors(origin: string | null): Record<string, string> {
  const allow = ALLOWED.length === 0 ? '*' : (origin && ALLOWED.includes(origin) ? origin : ALLOWED[0]);
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function reply(origin: string | null, status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(origin) });
  if (req.method !== 'POST') return reply(origin, 405, { ok: false, error: 'method' });

  // 1. Who is calling? Ask the database with the caller's own token: staff_me() fails unless active staff.
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return reply(origin, 401, { ok: false, error: 'not_signed_in' });
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await asCaller.auth.getUser(auth.slice(7));
  if (userErr || !userData?.user) return reply(origin, 401, { ok: false, error: 'not_signed_in' });
  const { data: me, error: meErr } = await asCaller.rpc('staff_me');
  if (meErr || !me || me.role !== 'owner') return reply(origin, 403, { ok: false, error: 'not_owner' });
  const callerId = userData.user.id;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(origin, 400, { ok: false, error: 'bad_request' }); }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  async function isStaff(id: string) {
    const { data } = await admin.from('staff').select('user_id').eq('user_id', id).maybeSingle();
    return !!data;
  }

  switch (body.action) {
    case 'create': {
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const name = String(body.display_name ?? '').trim();
      const role = body.role === 'owner' ? 'owner' : 'staff';
      if (!EMAIL_RE.test(email) || email.length > 254) return reply(origin, 400, { ok: false, error: 'invalid_email' });
      if (password.length < 10 || password.length > 72) return reply(origin, 400, { ok: false, error: 'weak_password' });
      if (name.length < 1 || name.length > 60) return reply(origin, 400, { ok: false, error: 'invalid_name' });

      const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !created?.user) {
        const exists = /already|registered|exists/i.test(error?.message ?? '');
        return reply(origin, exists ? 409 : 400, { ok: false, error: exists ? 'email_exists' : 'create_failed' });
      }
      const { error: insErr } = await admin.from('staff')
        .insert({ user_id: created.user.id, display_name: name, role, active: true });
      if (insErr) {
        await admin.auth.admin.deleteUser(created.user.id); // undo: no orphan account
        return reply(origin, 500, { ok: false, error: 'create_failed' });
      }
      return reply(origin, 200, { ok: true, user_id: created.user.id });
    }

    case 'reset_password': {
      const id = String(body.user_id ?? '');
      const password = String(body.password ?? '');
      if (!UUID_RE.test(id) || !(await isStaff(id))) return reply(origin, 404, { ok: false, error: 'not_found' });
      if (password.length < 10 || password.length > 72) return reply(origin, 400, { ok: false, error: 'weak_password' });
      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return reply(origin, 400, { ok: false, error: 'update_failed' });
      return reply(origin, 200, { ok: true });
    }

    case 'delete': {
      const id = String(body.user_id ?? '');
      if (id === callerId) return reply(origin, 400, { ok: false, error: 'cannot_change_self' });
      if (!UUID_RE.test(id) || !(await isStaff(id))) return reply(origin, 404, { ok: false, error: 'not_found' });
      const { error } = await admin.auth.admin.deleteUser(id); // staff row is removed by cascade; log keeps the name
      if (error) return reply(origin, 400, { ok: false, error: 'delete_failed' });
      return reply(origin, 200, { ok: true });
    }

    default:
      return reply(origin, 400, { ok: false, error: 'bad_request' });
  }
});
