const escapeHtml = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');


export default function renderPoolInviteEmail({poolName, inviteUrl, inviteEmail}:{
    poolName: string,
    inviteUrl: string,
    inviteEmail: string,
}): string {
    const safePoolName = escapeHtml(poolName);
    const safeInviteUrl = escapeHtml(inviteUrl);
    const safeInviteEmail = escapeHtml(inviteEmail);

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Join ${safePoolName} on WizPool</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f5f7;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background-color:#ffffff;">
            <tr>
              <td align="center" style="padding:32px 32px 24px;">
                <img src="https://assets.notificationapi.com/7mh2zw7biqvoy6lc0xvpbv4mog/1780254121991.png" width="249" height="76" alt="WizPool" style="display:block;width:249px;height:76px;border:0;" />
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:24px 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:28px;line-height:1.3;color:#111827;">
                Join ${safePoolName}!
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 16px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#111827;">
                You've been invited to join ${safePoolName} on WizPool.
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 0;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4fb;">
                  <tr>
                    <td style="padding:14px 16px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#111827;">
                      <strong>Important:</strong> Click the invite button below, and sign-up or login using ${safeInviteEmail} to join this pool.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:28px 32px;">
                <table role="presentation" cellpadding="0" cellspacing="0">
                  <tr>
                    <td align="center" bgcolor="#6768a9" style="border-radius:6px;background-color:#6768a9;">
                      <a href="${safeInviteUrl}" style="display:inline-block;padding:16px 32px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:600;letter-spacing:0.025em;color:#ffffff;text-decoration:none;border-radius:6px;background-color:#6768a9;">Join the Pool →</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#111827;">
                All the best with your pool!<br /><br />
                From,<br />
                The WizPool Team
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px;">
                <hr style="border:0;border-top:1px solid #e2e8f0;margin:0;" />
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:16px 32px 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#868e96;">
                You are receiving this email because you signed up or subscribed to our services.
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:0 32px 32px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;">
                <a href="{{ pingram.unsubscribe }}" style="color:#868e96;text-decoration:none;">Unsubscribe</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}


