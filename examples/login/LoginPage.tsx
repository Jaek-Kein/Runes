import { login, type Credentials } from './api';

// These are source-analysis fixtures, not a runnable React application.
// # £validateCredentials.func id=auth.validate-credentials feature=auth
export function validateCredentials(credentials: Credentials) {
  if (!credentials.email.includes('@') || credentials.password.length < 8) {
    throw new Error('Enter an email and a password of at least eight characters.');
  }
}

// # £handleSubmit.func id=auth.submit feature=auth
export async function handleSubmit(credentials: Credentials) {
  validateCredentials(credentials);
  return login(credentials);
}

// # £LoginForm.component id=auth.login-form feature=auth
export function LoginForm() {
  return <form onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void handleSubmit({ email: String(data.get('email') ?? ''), password: String(data.get('password') ?? '') });
  }}>
    <input name="email" type="email" />
    <input name="password" type="password" />
    <button type="submit">Sign in</button>
  </form>;
}

// # £LoginPage.entry id=auth.login-page feature=auth label="Sign in"
export default function LoginPage() {
  return <LoginForm />;
}
