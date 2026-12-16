import { AuthError, getUser, handleAuthCallback, logout, oauthLogin, onAuthChange } from '@netlify/identity';

const domain = 'vitstudent.ac.in';
const isVITEmail = (email) => typeof email === 'string'
  && /^[^@\s]+@vitstudent\.ac\.in$/i.test(email.trim());
const providerOf = (user) => user?.provider ?? user?.appMetadata?.provider ?? user?.app_metadata?.provider;
const isStudent = (user) => providerOf(user) === 'google' && isVITEmail(user?.email);

async function start() {
  let problem = '';
  let callbackUser = null;
  try {
    const callback = await handleAuthCallback();
    if (callback?.type === 'oauth') callbackUser = callback.user;
  } catch (error) {
    problem = error instanceof AuthError && error.status === 401
      ? `Use a Google account ending in @${domain}.`
      : 'Sign-in did not finish. Try again.';
  }
  let user = callbackUser || await getUser();
  if (user && !isStudent(user)) {
    await logout().catch(() => {});
    user = null;
    problem = `Use a Google account ending in @${domain}.`;
  }
  return { user, problem };
}

globalThis.GradePulseAuth = {
  start,
  signIn: () => oauthLogin('google'),
  signOut: () => logout(),
  onChange: (listener) => onAuthChange((_event, user) => listener(isStudent(user) ? user : null)),
};
