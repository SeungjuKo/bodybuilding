// 공유·그룹·탈퇴처럼 내 기록 저장소 밖의 서버 기능
import { db, isUnavailableRpcError, inn } from './supabaseRepo';

export interface Peer {
  userId: string;
  displayName: string;
  iShare: boolean;
  sharesWithMe: boolean;
  canCommentOnMe: boolean;
  iCanComment: boolean;
}
export interface Invite { token: string; canComment: boolean; createdAt: string; expiresAt: string }
export interface Group { id: string; name: string; ownerId: string; inviteCode: string; createdAt: string }
export interface GroupMember { userId: string; displayName: string; joinedAt: string; isOwner: boolean }
export interface GymPreview { name: string; machineCount: number; alreadyMember: boolean }
export interface GymOverview { gymId: string; name: string; machineCount: number; memberCount: number; isOwner: boolean }
export interface GymMachineInput {
  name: string;
  brandId?: string | null;
  machineId?: string | null;
  muscleGroup?: string | null;
  label?: string;
  guide?: string;
}
export interface GymMachine extends Required<GymMachineInput> {
  id: string;
  gymId: string;
  createdAt: string;
  updatedAt: string;
}
export interface LeaderRow {
  userId: string; displayName: string; foodDays: number; workoutDays: number; weighDays: number; cardioKcal: number; mileage: number;
}
export type ReportReason = 'spam' | 'harassment' | 'hate' | 'sexual' | 'self_harm' | 'other';
export interface BlockedUser { blockedId: string; displayName: string; createdAt: string }

const unwrap = <T,>(r: { data: T; error: unknown }) => {
  if (r.error) throw r.error;
  return r.data;
};
const camel = <T,>(rows: unknown) => ((rows as Record<string, unknown>[]) ?? []).map((r) => inn(r, true) as unknown as T);
const gymMachineCols = 'id, gym_id, brand_id, machine_id, name, muscle_group, label, guide, created_at, updated_at';

function gymMachineFields({ name, brandId, machineId, muscleGroup, label, guide }: Partial<GymMachineInput>) {
  return { name, brand_id: brandId, machine_id: machineId, muscle_group: muscleGroup, label, guide };
}

export const cloud = {
  async peers(): Promise<Peer[]> {
    return camel<Peer>(unwrap(await db().rpc('my_peers')));
  },
  async invites(): Promise<Invite[]> {
    return camel<Invite>(unwrap(await db().from('share_invites').select('token, can_comment, created_at, expires_at').order('created_at', { ascending: false })));
  },
  async createInvite(canComment: boolean): Promise<Invite> {
    const row = unwrap(await db().from('share_invites').insert({ can_comment: canComment }).select('token, can_comment, created_at, expires_at').single());
    return inn(row as Record<string, unknown>, true) as unknown as Invite;
  },
  async deleteInvite(token: string) {
    unwrap(await db().from('share_invites').delete().eq('token', token));
  },
  async peekInvite(token: string): Promise<{ ownerName: string; canComment: boolean; expired: boolean; isSelf: boolean } | null> {
    const rows = camel<{ ownerName: string; canComment: boolean; expired: boolean; isSelf: boolean }>(unwrap(await db().rpc('peek_share_invite', { p_token: token })));
    return rows[0] ?? null;
  },
  async acceptInvite(token: string): Promise<string> {
    return unwrap(await db().rpc('accept_share_invite', { p_token: token })) as string;
  },
  /** 내가 공유한 사람의 열람 중단 */
  async revokeViewer(viewerId: string, me: string) {
    unwrap(await db().from('shares').delete().eq('owner_id', me).eq('viewer_id', viewerId));
  },
  /** 공유받은 기록 그만 보기 */
  async leaveShare(ownerId: string, me: string) {
    unwrap(await db().from('shares').delete().eq('owner_id', ownerId).eq('viewer_id', me));
  },
  async setViewerComment(viewerId: string, me: string, canComment: boolean) {
    unwrap(await db().from('shares').update({ can_comment: canComment }).eq('owner_id', me).eq('viewer_id', viewerId));
  },

  async groups(): Promise<Group[]> {
    return camel<Group>(unwrap(await db().from('groups').select('id, name, owner_id, invite_code, created_at').order('created_at')));
  },
  async createGroup(name: string): Promise<string> {
    return unwrap(await db().rpc('create_group', { p_name: name })) as string;
  },
  async peekGroup(code: string): Promise<{ groupId: string; name: string; memberCount: number; alreadyMember: boolean } | null> {
    const rows = camel<{ groupId: string; name: string; memberCount: number; alreadyMember: boolean }>(unwrap(await db().rpc('peek_group', { p_code: code })));
    return rows[0] ?? null;
  },
  async joinGroup(code: string): Promise<string> {
    const gid = unwrap(await db().rpc('join_group', { p_code: code })) as string | null;
    if (!gid) throw new Error('group_not_found');
    return gid;
  },
  async regenerateCode(groupId: string): Promise<string> {
    return unwrap(await db().rpc('regenerate_group_code', { p_group: groupId })) as string;
  },
  async renameGroup(groupId: string, name: string) {
    unwrap(await db().from('groups').update({ name }).eq('id', groupId));
  },
  async deleteGroup(groupId: string) {
    unwrap(await db().from('groups').delete().eq('id', groupId));
  },
  async leaveGroup(groupId: string, userId: string) {
    unwrap(await db().from('group_members').delete().eq('group_id', groupId).eq('user_id', userId));
  },
  async members(groupId: string): Promise<GroupMember[]> {
    return camel<GroupMember>(unwrap(await db().rpc('group_member_list', { p_group: groupId })));
  },
  async leaderboard(groupId: string, from: string, to: string): Promise<LeaderRow[]> {
    return camel<Record<string, unknown>>(unwrap(await db().rpc('group_leaderboard', { p_group: groupId, p_from: from, p_to: to }))).map(
      (r) => ({ ...r, cardioKcal: Number(r.cardioKcal), mileage: Number(r.mileage) }) as unknown as LeaderRow,
    );
  },

  async isGymMember(gymId: string): Promise<boolean> {
    return unwrap(await db().rpc('is_gym_member', { p_gym: gymId })) as boolean;
  },
  async createGym(name: string): Promise<string> {
    return unwrap(await db().rpc('create_gym', { p_name: name })) as string;
  },
  async peekGym(code: string): Promise<GymPreview | null> {
    const rows = camel<GymPreview>(unwrap(await db().rpc('peek_gym', { p_code: code })));
    return rows[0] ?? null;
  },
  async joinGym(code: string): Promise<string> {
    return unwrap(await db().rpc('join_gym', { p_code: code })) as string;
  },
  async gymInviteCode(gymId: string): Promise<string> {
    return unwrap(await db().rpc('gym_invite_code', { p_gym: gymId })) as string;
  },
  async regenerateGymCode(gymId: string): Promise<string> {
    return unwrap(await db().rpc('regenerate_gym_code', { p_gym: gymId })) as string;
  },
  async gymOverview(): Promise<GymOverview[]> {
    return camel<GymOverview>(unwrap(await db().rpc('gym_overview')));
  },
  async renameGym(gymId: string, name: string) {
    unwrap(await db().from('gyms').update({ name: name.trim() }).eq('id', gymId));
  },
  async deleteGym(gymId: string) {
    unwrap(await db().from('gyms').delete().eq('id', gymId));
  },
  async leaveGym(gymId: string) {
    unwrap(await db().rpc('leave_gym', { p_gym: gymId }));
  },
  async removeGymMember(gymId: string, userId: string) {
    unwrap(await db().rpc('remove_gym_member', { p_gym: gymId, p_user: userId }));
  },
  async gymMachines(gymId: string): Promise<GymMachine[]> {
    return camel<GymMachine>(unwrap(await db().from('gym_machines').select(gymMachineCols)
      .eq('gym_id', gymId).order('created_at').order('id')));
  },
  async addGymMachine(gymId: string, machine: GymMachineInput): Promise<GymMachine> {
    const [created] = await cloud.addGymMachines(gymId, [machine]);
    return created;
  },
  async addGymMachines(gymId: string, machines: GymMachineInput[]): Promise<GymMachine[]> {
    if (machines.length === 0) return [];
    const rows = machines.map((machine) => ({ ...gymMachineFields(machine), gym_id: gymId }));
    return camel<GymMachine>(unwrap(await db().from('gym_machines').insert(rows, { defaultToNull: false })
      .select(gymMachineCols)));
  },
  async updateGymMachine(gymId: string, machineId: string, changes: Partial<GymMachineInput>) {
    unwrap(await db().from('gym_machines').update(gymMachineFields(changes)).eq('gym_id', gymId).eq('id', machineId));
  },
  async deleteGymMachine(gymId: string, machineId: string) {
    unwrap(await db().from('gym_machines').delete().eq('gym_id', gymId).eq('id', machineId));
  },

  async savePushSubscription(sub: PushSubscriptionJSON) {
    unwrap(await db().rpc('save_push_subscription', {
      p_endpoint: sub.endpoint, p_p256dh: sub.keys?.p256dh, p_auth_secret: sub.keys?.auth, p_user_agent: navigator.userAgent,
    }));
  },
  async deletePushSubscription(endpoint: string) {
    unwrap(await db().from('push_subscriptions').delete().eq('endpoint', endpoint));
  },
  /** 'deleted': 계정까지 삭제 · 'data_deleted': 기록만 삭제 (계정 삭제는 운영자 처리) */
  async deleteMyAccount(): Promise<string> {
    return unwrap(await db().rpc('delete_my_account')) as string;
  },

  async reportComment(commentId: string, reason: ReportReason, detail?: string): Promise<string> {
    return unwrap(await db().rpc('report_comment', {
      p_comment_id: commentId, p_reason: reason, p_detail: detail ?? '',
    })) as string;
  },
  async contentReportReady(): Promise<boolean> {
    const { data, error } = await db().rpc('content_report_ready');
    if (error) {
      if (isUnavailableRpcError(error)) return false;
      return false;
    }
    return Boolean(data);
  },
  async reportGym(gymId: string, reason: ReportReason, detail?: string): Promise<string> {
    return unwrap(await db().rpc('report_gym', {
      p_gym_id: gymId, p_reason: reason, p_detail: detail ?? '',
    })) as string;
  },
  async reportGymMachine(machineId: string, reason: ReportReason, detail?: string): Promise<string> {
    return unwrap(await db().rpc('report_gym_machine', {
      p_machine_id: machineId, p_reason: reason, p_detail: detail ?? '',
    })) as string;
  },
  async reportGroup(groupId: string, reason: ReportReason, detail?: string): Promise<string> {
    return unwrap(await db().rpc('report_group', {
      p_group_id: groupId, p_reason: reason, p_detail: detail ?? '',
    })) as string;
  },
  async blockGymOwner(gymId: string): Promise<void> {
    unwrap(await db().rpc('block_gym_owner', { p_gym_id: gymId }));
  },
  async blockUser(targetId: string): Promise<void> {
    unwrap(await db().rpc('block_user', { p_target: targetId }));
  },
  async unblockUser(targetId: string): Promise<void> {
    unwrap(await db().rpc('unblock_user', { p_target: targetId }));
  },
  async myBlocks(): Promise<BlockedUser[]> {
    return camel<BlockedUser>(unwrap(await db().rpc('my_blocks')));
  },
};
