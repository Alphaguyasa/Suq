import { expect, it, vi } from 'vitest';

const signUpCall = vi.fn();
vi.mock('./client', () => ({ getSupabase: () => ({ auth: { signUp: signUpCall } }) }));

const { signUp } = await import('./auth');
const user = { id: 'u1', email: 'a@b.et' };

it('is not signed in while the email still has to be confirmed', async () => {
  // Supabase answers with the new user and no session.
  signUpCall.mockResolvedValue({ data: { user, session: null }, error: null });
  await expect(signUp('a@b.et', 'x')).resolves.toBeNull();
});

it('is signed in at once when the project does not ask for a confirmation', async () => {
  signUpCall.mockResolvedValue({ data: { user, session: { access_token: 't' } }, error: null });
  await expect(signUp('a@b.et', 'x')).resolves.toEqual(user);
});
