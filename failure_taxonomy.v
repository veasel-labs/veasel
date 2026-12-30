module main

pub enum FailureClass {
	transient_network
	rate_limited
	auth_required
	permission_denied
	budget_exceeded
	verification_failed
	merge_conflict
	cancelled
	fatal
}

pub struct FailureClassification {
pub:
	class                     FailureClass
	retryable                 bool
	suggested_backoff_seconds int  @[json: 'suggested_backoff_seconds']
	user_action_required      bool @[json: 'user_action_required']
	summary                   string
}

fn failure_is_word_byte(b u8) bool {
	return (b >= `a` && b <= `z`) || (b >= `0` && b <= `9`) || b == `_`
}

fn failure_contains_token(lower string, token string) bool {
	if token.len == 0 || lower.len < token.len {
		return false
	}
	mut pos := 0
	for {
		idx := lower.index_after(token, pos) or { return false }
		left_ok := idx == 0 || !failure_is_word_byte(lower[idx - 1])
		right_idx := idx + token.len
		right_ok := right_idx >= lower.len || !failure_is_word_byte(lower[right_idx])
		if left_ok && right_ok {
			return true
		}
		pos = idx + 1
	}
	return false
}

fn failure_contains_any(lower string, patterns []string) bool {
	for pat in patterns {
		if lower.contains(pat) {
			return true
		}
	}
	return false
}

// classify_runtime_failure deterministically maps raw runtime/tool/git/HTTP
// error text into a canonical FailureClassification for retry, backoff, and
// recovery decisions across Veasel orchestration modules.
pub fn classify_runtime_failure(raw_error string) FailureClassification {
	lower := raw_error.trim_space().to_lower()
	if lower.len == 0 {
		return FailureClassification{
			class:                     .fatal
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      true
			summary:                   'Unrecoverable runtime failure with no error detail.'
		}
	}

	if failure_contains_any(lower, [
		'cancelled',
		'canceled',
		'idle_timeout',
		'idle timeout',
		'aborted by user',
		'sigint',
		'sigterm',
	]) {
		return FailureClassification{
			class:                     .cancelled
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      false
			summary:                   'Operation was cancelled or reached idle timeout.'
		}
	}

	if failure_contains_any(lower, [
		'budget_exceeded',
		'budget exceeded',
		'cost ceiling',
		'cost_ceiling',
		'token limit',
		'token_limit',
		'token budget',
		'spend limit',
		'spending limit',
		'quota exceeded',
		'insufficient_quota',
		'insufficient quota',
		'allowance exceeded',
		'max_tokens_exceeded',
	]) {
		return FailureClassification{
			class:                     .budget_exceeded
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      true
			summary:                   'Execution stopped because a token or cost budget ceiling was reached.'
		}
	}

	if failure_contains_token(lower, '429') || failure_contains_any(lower, [
		'too many requests',
		'rate limit',
		'rate_limit',
		'rate-limit',
		'ratelimit',
		'retry-after',
		'retry after',
		'throttled',
		'throttling',
		'overloaded_error',
	]) {
		return FailureClassification{
			class:                     .rate_limited
			retryable:                 true
			suggested_backoff_seconds: 30
			user_action_required:      false
			summary:                   'Upstream rate limit reached; safe to retry after backoff.'
		}
	}

	if failure_contains_token(lower, '401') || failure_contains_token(lower, '403')
		|| failure_contains_any(lower, [
			'auth_required',
			'unauthenticated',
			'unauthorized',
			'not authenticated',
			'authentication failed',
			'authentication required',
			'invalid api key',
			'invalid_api_key',
			'missing api key',
			'token expired',
			'expired token',
			'login required',
			'not logged in',
			'please log in',
			're-authenticate',
			'reauthenticate',
		]) || failure_contains_token(lower, 'login') {
		return FailureClassification{
			class:                     .auth_required
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      true
			summary:                   'Authentication credentials are missing, invalid, or expired.'
		}
	}

	if failure_contains_any(lower, [
		'permission denied',
		'permission_denied',
		'approval denied',
		'approval_denied',
		'policy denied',
		'policy_denied',
		'access denied',
		'denied by policy',
		'operation not permitted',
		'eacces',
		'eperm',
	]) {
		return FailureClassification{
			class:                     .permission_denied
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      true
			summary:                   'Action was blocked by permission or approval policy.'
		}
	}

	if failure_contains_any(lower, [
		'merge conflict',
		'merge_conflict',
		'rebase conflict',
		'rebase_conflict',
		'conflict (content)',
		'automatic merge failed',
		'could not apply',
		'unmerged paths',
		'both modified:',
		'not a fast-forward',
	]) {
		return FailureClassification{
			class:                     .merge_conflict
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      true
			summary:                   'Git merge or rebase conflict requires resolution.'
		}
	}

	if failure_contains_any(lower, [
		'verification failed',
		'verification_failed',
		'post-rebase verification failed',
		'post-rebase diff check failed',
		'refinery_verification_required',
		'test failed',
		'tests failed',
		'assertion failed',
		'lint failed',
		'build failed',
		'compile failed',
	]) {
		return FailureClassification{
			class:                     .verification_failed
			retryable:                 false
			suggested_backoff_seconds: 0
			user_action_required:      true
			summary:                   'Verification or test check failed; code updates are required.'
		}
	}

	if failure_contains_token(lower, 'eof') || failure_contains_token(lower, '502')
		|| failure_contains_token(lower, '503') || failure_contains_token(lower, '504')
		|| failure_contains_any(lower, [
			'connection reset',
			'connection refused',
			'connection closed',
			'broken pipe',
			'econnreset',
			'econnrefused',
			'etimedout',
			'ehostunreach',
			'enetunreach',
			'timeout',
			'timed out',
			'temporary failure in name resolution',
			'temporary dns',
			'dns lookup failed',
			'no such host',
			'tls handshake',
			'bad gateway',
			'service unavailable',
			'gateway timeout',
			'network error',
			'socket hang up',
		]) {
		return FailureClassification{
			class:                     .transient_network
			retryable:                 true
			suggested_backoff_seconds: 5
			user_action_required:      false
			summary:                   'Transient network or transport error; safe to retry with backoff.'
		}
	}

	return FailureClassification{
		class:                     .fatal
		retryable:                 false
		suggested_backoff_seconds: 0
		user_action_required:      true
		summary:                   'Unrecoverable runtime failure requiring manual inspection.'
	}
}
