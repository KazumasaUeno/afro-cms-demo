/** Firebase Auth のエラーを画面の文言に（どのメールが登録済みかを推測させない言い方にする） */
export function authErrorMessage(e: unknown): string {
  const code = typeof e === 'object' && e && 'code' in e ? String((e as { code: unknown }).code) : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'メールアドレスまたはパスワードが正しくありません';
    case 'auth/email-already-in-use':
      return 'このメールアドレスは登録済みです。「ログイン」からお進みください。パスワードがわからない場合は「パスワードを忘れた方」から再設定できます';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return 'パスワードは 8 文字以上で入力してください';
    case 'auth/too-many-requests':
      return '試行回数が多すぎます。しばらく待ってからお試しください';
    case 'auth/network-request-failed':
      return '通信できませんでした。接続を確かめてもう一度お試しください';
    // AWS 版（src/aws/auth）。1 種類の文言だけ（どれが違うかを推測させない）
    case 'aws/bad-code':
      return '確認コードが正しくありません。認証アプリに表示されている最新の 6 桁を入力してください';
    default:
      return 'うまくいきませんでした。もう一度お試しください';
  }
}
