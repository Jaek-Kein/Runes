import { login, type Credentials } from './api';
export { validateCredentials } from './api';

// These are source-analysis fixtures, not a runnable React application.
// # £handleSubmit.func id=auth.submit feature=auth
export async function handleSubmit(credentials: Credentials) {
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
