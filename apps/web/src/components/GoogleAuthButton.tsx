import { useState } from 'react';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { AlertCircle, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

interface GoogleAuthButtonProps {
  onSuccessRedirect: () => void;
  onErrorMessage: (message: string | null) => void;
}

export function GoogleAuthButton({
  onSuccessRedirect,
  onErrorMessage,
}: GoogleAuthButtonProps) {
  const { googleClientId, loginWithGoogle } = useAuth();
  const [authenticating, setAuthenticating] = useState(false);

  if (!googleClientId) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            <strong>Continue with Google</strong> requires{' '}
            <code className="font-mono text-amber-900">GOOGLE_CLIENT_ID</code> and{' '}
            <code className="font-mono text-amber-900">VITE_GOOGLE_CLIENT_ID</code> in{' '}
            <code className="font-mono text-amber-900">.env</code>.
          </span>
        </div>
      </div>
    );
  }

  return (
    <GoogleOAuthProvider clientId={googleClientId}>
      <div className="relative flex flex-col items-center">
        {authenticating && (
          <div className="mb-2 flex items-center gap-2 text-xs text-emerald-700">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Verifying Google account...
          </div>
        )}
        <div className="flex w-full justify-center overflow-hidden rounded-xl">
          <GoogleLogin
            onSuccess={async (credentialResponse) => {
              onErrorMessage(null);
              const idToken = credentialResponse.credential;
              if (!idToken) {
                onErrorMessage(
                  'Google sign-in did not return a credential. Please try again.',
                );
                return;
              }
              setAuthenticating(true);
              try {
                await loginWithGoogle(idToken);
                onSuccessRedirect();
              } catch (err) {
                if (err instanceof ApiClientError) {
                  onErrorMessage(err.message);
                } else {
                  onErrorMessage('Google sign-in failed. Please try again.');
                }
              } finally {
                setAuthenticating(false);
              }
            }}
            onError={() => {
              onErrorMessage(
                'Google sign-in was cancelled or could not be completed.',
              );
            }}
            theme="outline"
            shape="pill"
            size="large"
            text="continue_with"
            width="360"
          />
        </div>
      </div>
    </GoogleOAuthProvider>
  );
}
