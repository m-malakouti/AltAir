import { useState } from 'react';
import { Icon } from '@/components/ui/Icon';

export function GoogleAvatar({ picture }: { picture?: string }) {
  const [failed, setFailed] = useState(false);
  return picture && !failed ? (
    <img
      className="google-account-avatar"
      src={picture}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  ) : (
    <Icon name="user" />
  );
}
