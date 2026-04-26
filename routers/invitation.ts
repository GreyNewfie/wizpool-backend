import { Router, Request, Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { supabase } from '../db';
import { createClerkClient } from '@clerk/backend';

const router = Router();
const clerkClient = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY,
});

router.post('/:poolId', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { poolId } = req.params;
    const { email, playerId } = req.body;
    const requestorId = authReq.auth.userId;

    if (!email || !playerId)
      return res.status(400).json({ error: 'Email and playerId are required' });

    // Step 1: Verify the requester is the pool owner
    const { data: pool, error: poolError } = await supabase
      .from('user_pools')
      .select('*')
      .eq('pool_id', poolId)
      .eq('user_id', requestorId)
      .single();

    if (poolError || !pool)
      return res
        .status(404)
        .json({ error: 'Pool not found or you are not the owner.' });

    // Step 2: Check if the email belongs to an existing Clerk user
    let inviteeId: string | null = null;
    try {
      const users = await clerkClient.users.getUserList({ query: email });

      if (users.data.length > 0) inviteeId = users.data[0].id;
    } catch (error) {
      console.error(
        'Error checking if invitee is an existing Clerk user:',
        error,
      );
    }

    // Step 3: Check if invitation already exists
    const { data: existingInvite } = await supabase
      .from('pool_invitations')
      .select('*')
      .eq('pool_id', poolId)
      .eq('invitee_email', email)
      .eq('status', 'pending')
      .maybeSingle();

    if (existingInvite)
      return res
        .status(400)
        .json({ error: 'An invitation for this email already exists' });

    // Step 4: Create the invitation
    const { data: invitation, error: inviteError } = await supabase
      .from('pool_invitations')
      .insert({
        pool_id: poolId,
        inviter_id: userId,
        invitee_email: email,
        invitee_id: inviteeId,
        player_id: playerId,
        status: 'pending',
      })
      .select()
      .single();

    if (inviteError || !invitation)
      throw new Error('Failed to create invitation');

    const invitationId = invitation.id;

    // Check if invitee has a Clerk account, if so add them to user pools
    if (inviteeId) {
      const { error: userPoolError } = await supabase
        .from('user_pools')
        .insert({
          user_id: inviteeId,
          pool_id: poolId,
        });

      if (userPoolError) throw userPoolError;

      // Add user's Clerk user ID to pool_players to validate the user during live draft
      const { error: addClerkUserIdError } = await supabase
        .from('pool_players')
        .update({ user_id: inviteeId })
        .eq('pool_id', poolId)
        .eq('player_id', playerId);

      if (addClerkUserIdError) throw addClerkUserIdError;

      const { error: updateInviteError } = await supabase
        .from('pool_invitations')
        .update({ status: 'accepted' })
        .eq('id', invitationId);

      if (updateInviteError) throw updateInviteError;
    } else {
      try {
        console.log('Creating Clerk invitation for:', email, 'with metadata:', {
          poolId,
          invitationId,
        });

        await clerkClient.invitations.createInvitation({
          emailAddress: email,
          redirectUrl: 'https://wizpool-app.vercel.app/accept-invite',
          publicMetadata: {
            poolId: poolId,
            invitationId: invitationId,
          },
        });

        console.log('Successfully created Clerk invitation for:', email);
      } catch (clerkError: unknown) {
        console.error('Clerk invitation creation error:', {
          error: clerkError,
          email,
          poolId,
          invitationId,
        });
        const errorMessage =
          clerkError instanceof Error
            ? clerkError.message
            : 'Unknown error occurred';
        throw new Error(`Failed to create Clerk invitation: ${errorMessage}`);
      }
    }

    res.status(200).json({
      message: 'Invitation created successfully',
      inviteeId: inviteeId,
    });
  } catch (error) {
    console.error('Error creating invitation:', error);
    res.status(500).json({ error: 'Failed to create invitation' });
  }
});

router.put('/:poolId/accept', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { poolId } = req.params;

    // Verify this user is the invitee by finding a pending invitation for their email
    const user = await clerkClient.users.getUser(userId);
    const userEmail = user.emailAddresses[0].emailAddress.toLowerCase();

    const { data: invitation, error: invitationError } = await supabase
      .from('pool_invitations')
      .select('*')
      .eq('pool_id', poolId)
      .eq('invitee_email', userEmail)
      .eq('status', 'pending')
      .single();

    if (invitationError || !invitation)
      return res
        .status(404)
        .json({ error: 'Invitation not found or has already been accepted' });

    // Add user to user pool
    const { error: addUserError } = await supabase.from('user_pools').insert({
      user_id: userId,
      pool_id: poolId,
    });

    if (addUserError) throw addUserError;

    // Add user's Clerk ID to pool_players table to validate player during live draft
    const { error: addClerkUserIdError } = await supabase
      .from('pool_players')
      .update({ user_id: userId })
      .eq('player_id', invitation.player_id)
      .eq('pool_id', poolId);

    if (addClerkUserIdError) throw addClerkUserIdError;

    const { error: updateInviteError } = await supabase
      .from('pool_invitations')
      .update({ status: 'accepted', invitee_id: userId })
      .eq('id', invitation.id);

    if (updateInviteError) throw updateInviteError;

    // Remove metadata from user once invitation has been accepted
    await clerkClient.users.updateUserMetadata(userId, {
      publicMetadata: undefined,
    });

    res.status(200).json({
      message: 'Invitation accepted successfully',
      poolId: poolId,
    });
  } catch (error) {
    console.error('Error accepting invitation:', error);
    res.status(500).json({ error: 'Failed to accept invitation' });
  }
});

export default router;
