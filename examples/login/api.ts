export interface Credentials {
  email: string;
  password: string;
}

// # £login.http id=auth.login-request feature=auth label="Create a session"
export async function login(credentials: Credentials) {
  const response = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (!response.ok) throw new Error('Login failed');
  return response.json();
}
