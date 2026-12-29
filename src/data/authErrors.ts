/** Supabase Auth 오류를 한국어로 바꾼다 */
export function authErrorKo(e: { message?: string; code?: string; status?: number } | null | undefined): string {
  if (!e) return '';
  const code = e.code ?? '';
  const m = (e.message ?? '').toLowerCase();
  const map: Record<string, string> = {
    invalid_credentials: '이메일 또는 비밀번호가 맞지 않습니다.',
    email_not_confirmed: '이메일 인증을 마치지 않았습니다. 받은 메일의 확인 링크를 눌러 주세요.',
    user_already_exists: '이미 가입된 이메일입니다. 로그인하거나 비밀번호를 재설정하세요.',
    email_exists: '이미 가입된 이메일입니다. 로그인하거나 비밀번호를 재설정하세요.',
    weak_password: '비밀번호가 너무 약합니다. 8자 이상, 문자와 숫자를 섞어 주세요.',
    over_email_send_rate_limit: '메일을 너무 자주 요청했습니다. 잠시 후 다시 시도하세요.',
    over_request_rate_limit: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
    signup_disabled: '지금은 새 가입을 받지 않습니다. 운영자에게 초대를 요청하세요.',
    email_address_invalid: '사용할 수 없는 이메일 주소입니다.',
    same_password: '이전과 다른 비밀번호를 입력하세요.',
    captcha_failed: '봇 확인에 실패했습니다. 다시 시도하세요.',
    otp_expired: '링크가 만료되었습니다. 다시 요청하세요.',
    session_not_found: '로그인이 만료되었습니다. 다시 로그인하세요.',
    reauthentication_needed: '보안을 위해 다시 로그인한 뒤 시도하세요.',
  };
  if (map[code]) return map[code];
  if (m.includes('invalid login credentials')) return map.invalid_credentials;
  if (m.includes('email not confirmed')) return map.email_not_confirmed;
  if (m.includes('already registered')) return map.user_already_exists;
  if (m.includes('password should be')) return map.weak_password;
  if (m.includes('rate limit')) return map.over_email_send_rate_limit;
  if (m.includes('signups not allowed')) return map.signup_disabled;
  if (m.includes('captcha')) return map.captcha_failed;
  if (m.includes('failed to fetch') || m.includes('network')) return '네트워크에 연결할 수 없습니다. 연결을 확인하세요.';
  return e.message ?? '알 수 없는 오류가 발생했습니다.';
}

/** 서버 함수에서 던진 오류 코드 → 한국어 */
export function rpcErrorKo(e: unknown): string {
  const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  const map: Record<string, string> = {
    invite_not_found: '초대 링크를 찾을 수 없습니다. 이미 사용했거나 취소된 링크입니다.',
    invite_expired: '초대 링크가 만료되었습니다. 새 링크를 요청하세요.',
    invite_self: '내가 만든 초대 링크입니다. 다른 사람에게 보내 주세요.',
    group_not_found: '그룹을 찾을 수 없습니다. 초대 코드를 확인하세요.',
    group_full: '그룹 인원이 가득 찼습니다 (최대 50명).',
    not_group_owner: '그룹을 만든 사람만 할 수 있습니다.',
    not_a_member: '그룹 멤버만 볼 수 있습니다.',
    gym_not_found: '헬스장을 찾을 수 없습니다. 초대 코드를 확인하세요.',
    gym_machine_not_found: '기구를 찾을 수 없습니다. 이미 삭제되었거나 볼 수 없는 기구입니다.',
    not_gym_owner: '헬스장을 만든 사람만 할 수 있습니다.',
    gym_invalid_name: '헬스장 이름은 1~40자로 입력해 주세요.',
    gym_owner_limit: '헬스장은 한 사람당 최대 10곳까지 만들 수 있습니다.',
    gym_member_limit: '헬스장에 최대 500명까지 들어올 수 있습니다.',
    gym_machine_limit: '헬스장에 기구를 최대 500대까지 등록할 수 있습니다.',
    gym_machine_duplicate: '같은 카탈로그 기구가 이 번호나 자리에 이미 등록되어 있습니다.',
    gym_machine_invalid_name: '기구 이름은 1~60자로 입력해 주세요.',
    gym_machine_label_too_long: '기구 번호나 자리는 20자 이하로 입력해 주세요.',
    gym_machine_guide_too_long: '운동 방법은 2,000자 이하로 입력해 주세요.',
    gym_machine_cannot_move: '등록한 기구를 다른 헬스장으로 옮길 수 없습니다.',
    gym_owner_cannot_leave: '주인은 헬스장을 나갈 수 없습니다. 헬스장을 지우면 모든 구성원의 가입이 끝납니다.',
    goal_overlap: '다른 목표와 기간이 겹칩니다.',
    cannot_report_self: '내가 만든 항목이나 내 댓글은 신고할 수 없습니다.',
    comment_not_found: '댓글을 찾을 수 없습니다. 이미 삭제되었거나 볼 수 없는 댓글입니다.',
    already_reported: '이미 신고한 댓글입니다.',
    report_rate_limited: '하루 신고 한도(10건)에 도달했습니다. 내일 다시 시도해 주세요.',
    invalid_reason: '신고 까닭을 다시 선택해 주세요.',
    detail_too_long: '상세 내용은 500자 이하로 입력해 주세요.',
    cannot_block_self: '자기 자신은 차단할 수 없습니다.',
    user_not_found: '사용자를 찾을 수 없습니다.',
    blocked_user: '사용할 수 없는 초대 링크입니다.',
    group_rate_limited: '초대 코드를 너무 자주 시도했습니다. 10분 후 다시 시도하세요.',
    push_subscription_conflict: '이미 다른 계정에 연결된 알림 구독입니다.',
    invalid_push_endpoint: '올바른 알림 주소가 아닙니다.',
    invalid_push_keys: '알림 인증 키가 올바르지 않습니다.',
  };
  for (const [k, v] of Object.entries(map)) if (msg.includes(k)) return v;
  if (msg.includes('goals_no_overlap') || msg.includes('conflicting key value violates exclusion constraint')) return map.goal_overlap;
  if (msg.toLowerCase().includes('failed to fetch')) return '네트워크에 연결할 수 없습니다.';
  return msg;
}
