/**
 * Links that hand off to the phone's own Phone and Messages apps. A web page cannot place a 911
 * call or send a text itself: the person always confirms in the native app, from their own number,
 * which is what Text-to-911 requires.
 */

export interface DeviceHints { userAgent: string; maxTouchPoints?: number; platform?: string }

/** iPhone, iPad (including iPadOS reporting as a Mac) and iPod. */
export function isAppleMobile({ userAgent, maxTouchPoints = 0, platform = '' }: DeviceHints): boolean {
  if (/iPad|iPhone|iPod/.test(userAgent)) return true;
  return (platform === 'MacIntel' || /Macintosh/.test(userAgent)) && maxTouchPoints > 1;
}

/**
 * sms: link with a pre-filled body. iOS reads `sms:NUMBER&body=`, Android and others read
 * `sms:NUMBER?body=` (RFC 5724).
 */
export function smsHref(to: string, body: string, apple: boolean): string {
  const num = to.replace(/[^\d+]/g, '');
  if (!body) return `sms:${num}`;
  return `sms:${num}${apple ? '&' : '?'}body=${encodeURIComponent(body)}`;
}

export function telHref(to: string): string {
  return `tel:${to.replace(/[^\d+]/g, '')}`;
}

export function currentDeviceIsApple(): boolean {
  if (typeof navigator === 'undefined') return false;
  return isAppleMobile({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, platform: navigator.platform });
}
