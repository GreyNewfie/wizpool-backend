import { Router, Request, Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { supabase } from '../db';
import { createClerkClient } from '@clerk/backend';
import processInvitation from '../services/processInvitation';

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
      .eq('role', 'admin')
      .single();

    if (poolError || !pool)
      return res
        .status(403)
        .json({ error: 'Pool not found or you are not the owner.' });

    // Step 2: Process the invitation
    const result = await processInvitation(
      poolId,
      requestorId,
      playerId,
      email,
    );

    if (!result.success) {
      if (result.code === 'ALREADY_EXISTS')
        return res.status(400).json({ error: result.error });

      return res.status(500).json({
        error: result.error || 'Failed to process invitation',
      });
    }

    res.status(200).json({
      message: 'Invitation sent successfully',
      inviteeId: result.inviteeId,
      invitationId: result.invitationId,
    });
  } catch (error) {
    console.error('Error creating invitation:', error);
    res.status(500).json({ error: 'Failed to create invitation' });
  }
});

router.post('/:poolId/bulk', async (req: Request, res: Response) => {
  const authRequest = req as AuthenticatedRequest;
  const userId = authRequest.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { poolId } = req.params;
    const { invitations } = req.body;

    // Step 1: Verify the user is pool owner
    const { data: pool, error: poolError } = await supabase
      .from('user_pools')
      .select('*')
      .eq('pool_id', poolId)
      .eq('user_id', userId)
      .eq('role', 'admin')
      .single();

    if (!pool || poolError)
      return res
        .status(403)
        .json({ error: 'No pool was found or you are not the owner' });

    // Step 2: Process invitations
    if (!Array.isArray(invitations) || invitations.length === 0)
      return res
        .status(400)
        .json({ error: 'invitations must be a non-empty array' });

    if (invitations.some((i) => !i.email || !i.playerId)) {
      return res
        .status(400)
        .json({ error: 'Each invitation must have an email and playerId' });
    }

    const results = await Promise.all(
      invitations.map(async (invite) => {
        try {
          return await processInvitation(
            poolId,
            userId,
            invite.playerId,
            invite.email,
          );
        } catch (error) {
          return {
            success: false,
            email: invite.email,
            error: 'Unexpected error',
          };
        }
      }),
    );
    res.status(200).json({ message: 'Bulk invitations processed', results });
  } catch (error) {
    console.error('Error in bulk invitation:', error);
    res.status(500).json({ error: 'Failed to process bulk invitations' });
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
    const userEmails = user.emailAddresses.map((e) =>
      e.emailAddress.toLowerCase(),
    );

    const { data: invitation, error: invitationError } = await supabase
      .from('pool_invitations')
      .select('*')
      .eq('pool_id', poolId)
      .eq('status', 'pending')
      .or(`invitee_id.eq.${userId},invitee_email.in.(${userEmails.join(',')})`)
      .single();

    if (invitationError || !invitation) {
      await clerkClient.users.updateUserMetadata(userId, {
        publicMetadata: {
          poolId: null,
          invitationId: null,
        },
      });
      return res
        .status(404)
        .json({ error: 'Invitation not found or has already been accepted' });
    }

    // Add user to user pool
    const { error: addUserError } = await supabase.from('user_pools').insert({
      user_id: userId,
      pool_id: poolId,
      role: 'member',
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
      publicMetadata: {
        poolId: null,
        invitationId: null,
      },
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
