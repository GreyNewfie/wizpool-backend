import { supabase } from '../db';
import { createClerkClient } from '@clerk/backend';
import { Pingram } from 'pingram';
import renderPoolInviteEmail from '../emails/existingPlayerInvite';

const clerkClient = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY,
});

if (!process.env.PINGRAM_API_KEY)
  throw new Error('Missing PINGRAM_API_KEY environment variable');

const pingram = new Pingram({
  apiKey: process.env.PINGRAM_API_KEY,
});

export default async function processInvitation(
  poolId: string,
  inviterId: string,
  playerId: string,
  email: string,
) {
  const playerEmail = email.toLocaleLowerCase().trim();
  // Step 1: Check if the email belongs to an existing Clerk user
  let inviteeId: string | null = null;
  try {
    const users = await clerkClient.users.getUserList({
      emailAddress: [playerEmail],
    });

    if (users.data.length > 0) inviteeId = users.data[0].id;
  } catch (error) {
    console.error(
      'Error checking if invitee is an existing Clerk user:',
      error,
    );
  }

  // Step 2: Check if invitation already exists
  const { data: existingInvite } = await supabase
    .from('pool_invitations')
    .select('*')
    .eq('pool_id', poolId)
    .eq('invitee_email', playerEmail)
    .eq('status', 'pending')
    .maybeSingle();

  if (existingInvite)
    return {
      success: false,
      email,
      error: 'Already invited',
      code: 'ALREADY_EXISTS',
    };

  // Step 3: Create the invitation in Supabase to generate invitationId
  const { data: invitation, error: inviteError } = await supabase
    .from('pool_invitations')
    .insert({
      pool_id: poolId,
      inviter_id: inviterId,
      invitee_email: playerEmail,
      invitee_id: inviteeId,
      player_id: playerId,
      status: 'pending',
    })
    .select()
    .single();

  if (inviteError || !invitation)
    throw new Error('Failed to create invitation');

  const invitationId = invitation.id;

  // Step 4: Add invited players to the pool
  const { data: pool } = await supabase
    .from('pools')
    .select('name')
    .eq('id', poolId)
    .single();

  const { error: poolPlayerError } = await supabase
    .from('pool_players')
    .upsert({
      pool_id: poolId,
      pool_name: pool?.name || '',
      player_id: playerId,
      player_team_name: '',
    });

  if (poolPlayerError) {
    console.error(
      'Error adding invited player to pool_players:',
      poolPlayerError,
    );
    throw new Error('Failed to add player to pool');
  }

  if (!inviteeId) {
    // Step 5: For new users, send Clerk invitation
    try {
      const invitationResponse = await clerkClient.invitations.createInvitation(
        {
          emailAddress: playerEmail,
          redirectUrl: process.env.INVITE_REDIRECT_URL,
          publicMetadata: {
            poolId: poolId,
            poolName: pool?.name || 'a new pool',
            invitationId: invitationId,
            email: playerEmail,
          },
        },
      );

      console.log('Clerk Invitation Created:', invitationResponse);

      return {
        success: true,
        email,
        inviteeId,
        invitationId,
      };
    } catch (error) {
      console.error('Clerk createInvitation error:', error);
      await supabase.from('pool_invitations').delete().eq('id', invitationId);
      return { success: false, email, error: 'Failed to send invite email.' };
    }
  } else {
    // Step 6: For existing users, send the invitation through Pingram
    try {
      const poolName = pool?.name || 'a new pool';
      const inviteUrl = `${process.env.INVITE_REDIRECT_URL}?poolId=${poolId}`;
      
      const response = await pingram.email.send({
        type: 'pool_invite',
        to: playerEmail,
        subject: `Join ${poolName} on Wizpool`,
        html: renderPoolInviteEmail({
          poolName,
          inviteUrl,
          inviteEmail: playerEmail,
        }),
        fromName: 'Wizpool',
        fromAddress: 'noreply@wizpool.app',
      });

      if (!response.trackingId)
        return {
          success: false,
          email,
          error: 'Failed to send invite email',
        };

      return {
        success: true,
        email,
        inviteeId,
        invitationId,
      };
    } catch (error) {
      await supabase.from('pool_invitations').delete().eq('id', invitationId);
      return { success: false, email, error: 'Failed to send invite email' };
    }
  }
}
