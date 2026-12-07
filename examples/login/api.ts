export interface Credentials {
  email: string;
  password: string;
}

// # £login.http id=auth.login-request feature=auth label="Create a session"
export async function login(credentials: Credentials) {
  const response = await credentialGate(credentials);
  if (!response.ok) throw new Error('Login failed');
  return response.json();
}

// # £credentialGate.func id=card.8f32b27a-d97a-44e4-adcc-e0f002c4fe0f feature=auth label="Credential gate"
function credentialGate(credentials: Credentials) {
  validateCredentials(credentials);
  return fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
}

// # £validateCredentials.func id=auth.validate-credentials feature=auth
export function validateCredentials(credentials: Credentials) {
  if (!credentials.email.includes('@') || credentials.password.length < 8) {
    throw new Error('Enter an email and a password of at least eight characters.');
  }
}
