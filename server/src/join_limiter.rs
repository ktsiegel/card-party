//! Slows down anyone guessing room codes.
//!
//! Every attempt is counted before its code is looked up, and only a right code is
//! taken off the count again. So wrong codes add up, right ones are free, and
//! attempts made at the same moment can't slip past a limit together.
//!
//! ```
//! # use {hanabi_server::join_limiter::JoinLimiter, std::{net::IpAddr, time::Instant}};
//! # let mut limiter = JoinLimiter::new(Instant::now());
//! # let address = IpAddr::from([192, 0, 2, 1]);
//! # let code_exists = true;
//! match limiter.start_attempt(address, Instant::now()) {
//!     Err(blocked) => { /* Say to try again after `blocked.retry_after`. */ }
//!     Ok(attempt) if code_exists => limiter.code_was_right(attempt),
//!     Ok(_) => { /* Wrong code: it stays counted. */ }
//! }
//! ```
//!
//! For the caller:
//! - A code is right if its room exists, even if the room is full or has started.
//! - Don't use this for players reconnecting with a seat token. They then keep their
//!   seats even while the total limit is refusing new joins.
//! - Behind Fly.io's proxy, the connection's own address is the proxy's. The player's is
//!   in the `Fly-Client-IP` header. Trust it only on connections from that proxy, because
//!   anyone who reaches the server another way can put any address there.
//! - Keep one limiter behind a lock, and read the clock while holding it.

use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

/// Counts start at the first attempt and are forgotten this much later.
pub const WINDOW: Duration = Duration::from_secs(10 * 60);
/// Wrong codes from one IPv4 address or IPv6 /64, which is one home. Five players can
/// make five typos each and still have room to join together.
pub const PER_ADDRESS: u32 = 30;
/// Wrong codes from one IPv4 /24 or IPv6 /48. A single customer can own a whole /48, so
/// without this they could use up `TOTAL` alone.
pub const PER_NETWORK: u32 = 100;
/// Wrong codes from everyone. This also caps memory: see [`JoinLimiter::counts`].
pub const TOTAL: u32 = 1000;

/// An IPv6 prefix and its length. IPv4 is stored in its IPv4-mapped form.
type Prefix = (u128, u32);

#[derive(Debug)]
struct Count {
    start: Instant,
    used: u32,
}

impl Count {
    fn new(start: Instant) -> Self {
        Self { start, used: 0 }
    }

    /// Time until this count is forgotten; zero if that has passed.
    fn time_left(&self, now: Instant) -> Duration {
        WINDOW.saturating_sub(now.saturating_duration_since(self.start))
    }

    /// Takes one attempt off, unless it belonged to an earlier window.
    fn refund(&mut self, start: Instant) {
        if self.start == start {
            self.used = self.used.saturating_sub(1);
        }
    }
}

/// An attempt that may go ahead. It can't be copied, so it can't be refunded twice.
#[derive(Debug)]
pub struct Attempt {
    /// Each prefix, with the start of the window it was counted in.
    counted: [(Prefix, Instant); 2],
    total_start: Instant,
}

/// The attempt must be refused without saying whether its code is right.
#[derive(Debug, PartialEq, Eq)]
pub struct Blocked {
    pub retry_after: Duration,
}

#[derive(Debug)]
pub struct JoinLimiter {
    /// Holds at most `4 * TOTAL` entries, with no need to evict any. An entry needs an
    /// attempt that is in `total`, and an attempt adds at most two. When `total` starts
    /// again, only entries from the window just ended can remain.
    counts: HashMap<Prefix, Count>,
    total: Count,
}

impl JoinLimiter {
    pub fn new(now: Instant) -> Self {
        Self {
            counts: HashMap::new(),
            total: Count::new(now),
        }
    }

    /// Call before looking up the code. A blocked attempt isn't counted, so an address
    /// that keeps trying neither extends its own wait nor uses up the shared limits.
    pub fn start_attempt(&mut self, address: IpAddr, now: Instant) -> Result<Attempt, Blocked> {
        if self.total.time_left(now).is_zero() {
            self.total = Count::new(now);
            self.counts
                .retain(|_, count| !count.time_left(now).is_zero());
        }

        let [home, network] = prefixes(address);
        let retry_after = [
            (self.counts.get(&home), PER_ADDRESS),
            (self.counts.get(&network), PER_NETWORK),
            (Some(&self.total), TOTAL),
        ]
        .into_iter()
        .filter_map(|(count, limit)| count.filter(|count| count.used >= limit))
        .map(|count| count.time_left(now))
        .max()
        .unwrap_or_default();
        if !retry_after.is_zero() {
            return Err(Blocked { retry_after });
        }

        self.total.used += 1;
        let counted = [home, network].map(|prefix| {
            let count = self.counts.entry(prefix).or_insert(Count::new(now));
            if count.time_left(now).is_zero() {
                *count = Count::new(now);
            }
            count.used += 1;
            (prefix, count.start)
        });
        Ok(Attempt {
            counted,
            total_start: self.total.start,
        })
    }

    /// Takes a right code off the count. It leaves earlier wrong codes counted, so an
    /// attacker can't clear them by joining a room of their own.
    pub fn code_was_right(&mut self, attempt: Attempt) {
        self.total.refund(attempt.total_start);
        for (prefix, start) in attempt.counted {
            if let Some(count) = self.counts.get_mut(&prefix) {
                count.refund(start);
                if count.used == 0 {
                    self.counts.remove(&prefix);
                }
            }
        }
    }
}

/// The home and the wider network that an address belongs to.
fn prefixes(address: IpAddr) -> [Prefix; 2] {
    let (bits, lengths) = match address.to_canonical() {
        IpAddr::V4(v4) => (v4.to_ipv6_mapped().to_bits(), [128, 96 + 24]),
        IpAddr::V6(v6) => (v6.to_bits(), [64, 48]),
    };
    lengths.map(|length| (bits & (u128::MAX << (128 - length)), length))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    /// An address in its own home and network, different for each `n`.
    fn stranger(n: u32) -> IpAddr {
        IpAddr::from([0x2001, (n >> 16) as u16, n as u16, 0, 0, 0, 0, 1])
    }

    /// Makes `tries` wrong guesses and returns how many were let through.
    fn guess(limiter: &mut JoinLimiter, address: IpAddr, now: Instant, tries: u32) -> u32 {
        (0..tries)
            .filter(|_| limiter.start_attempt(address, now).is_ok())
            .count() as u32
    }

    #[test]
    fn a_group_on_one_wifi_network_is_not_blocked() {
        let now = Instant::now();
        let mut limiter = JoinLimiter::new(now);
        let wifi = ip("203.0.113.7");
        assert_eq!(guess(&mut limiter, wifi, now, 5 * 5), 5 * 5);
        for _reload in 0..100 {
            let together = [(); 5].map(|()| limiter.start_attempt(wifi, now).unwrap());
            for attempt in together {
                limiter.code_was_right(attempt);
            }
        }
    }

    #[test]
    fn repeated_wrong_codes_are_blocked_until_the_window_ends() {
        let start = Instant::now();
        let mut limiter = JoinLimiter::new(start);
        let guesser = ip("203.0.113.7");
        // These are all in progress at once: none has reported its outcome.
        assert_eq!(guess(&mut limiter, guesser, start, 500), PER_ADDRESS);
        assert_eq!(guess(&mut limiter, ip("203.0.113.8"), start, 1), 1);

        let second = Duration::from_secs(1);
        let blocked = limiter.start_attempt(guesser, start + WINDOW - second);
        assert_eq!(blocked.unwrap_err().retry_after, second);
        assert_eq!(
            guess(&mut limiter, guesser, start + WINDOW, 500),
            PER_ADDRESS
        );
    }

    #[test]
    fn a_right_code_does_not_clear_wrong_ones() {
        let now = Instant::now();
        let mut limiter = JoinLimiter::new(now);
        let guesser = ip("203.0.113.7");
        let mut wrong = 0;
        for _ in 0..500 {
            if let Ok(attempt) = limiter.start_attempt(guesser, now) {
                limiter.code_was_right(attempt);
            }
            wrong += guess(&mut limiter, guesser, now, 1);
        }
        assert_eq!(wrong, PER_ADDRESS);
    }

    #[test]
    fn a_late_right_code_is_not_taken_off_a_newer_window() {
        let start = Instant::now();
        let mut limiter = JoinLimiter::new(start);
        let guesser = ip("203.0.113.7");
        let late = limiter.start_attempt(guesser, start).unwrap();
        guess(&mut limiter, guesser, start + WINDOW, PER_ADDRESS);
        limiter.code_was_right(late);
        assert_eq!(guess(&mut limiter, guesser, start + WINDOW, 1), 0);
        assert_eq!(limiter.total.used, PER_ADDRESS);
    }

    #[test]
    fn addresses_are_grouped_by_who_controls_them() {
        let same = |a, b| {
            let (a, b) = (prefixes(ip(a)), prefixes(ip(b)));
            [a[0] == b[0], a[1] == b[1]]
        };
        assert_eq!(
            same("2001:db8:1:2::1", "2001:db8:1:2:ffff::9"),
            [true, true]
        );
        assert_eq!(same("2001:db8:1:2::1", "2001:db8:1:3::1"), [false, true]);
        assert_eq!(same("2001:db8:1:2::1", "2001:db8:2:2::1"), [false, false]);
        assert_eq!(same("192.0.2.1", "::ffff:192.0.2.1"), [true, true]);
        assert_eq!(same("192.0.2.1", "192.0.2.2"), [false, true]);
        assert_eq!(same("192.0.2.1", "192.0.3.1"), [false, false]);
    }

    #[test]
    fn one_network_cannot_use_up_the_total() {
        let now = Instant::now();
        let mut limiter = JoinLimiter::new(now);
        let allowed: u32 = (0..5000)
            .map(|n| IpAddr::from([0x2001, 0xdb8, 1, n, 0, 0, 0, 1]))
            .map(|address| guess(&mut limiter, address, now, 1))
            .sum();
        assert_eq!(allowed, PER_NETWORK);
        assert_eq!(guess(&mut limiter, ip("203.0.113.7"), now, 1), 1);
    }

    #[test]
    fn guesses_from_many_addresses_hit_the_total() {
        let start = Instant::now();
        let mut limiter = JoinLimiter::new(start);
        let mut flood = |now| -> u32 {
            (0..5000)
                .map(|n| guess(&mut limiter, stranger(n), now, 1))
                .sum()
        };
        assert_eq!(flood(start), TOTAL);
        assert_eq!(flood(start + WINDOW / 2), 0);
        assert_eq!(flood(start + WINDOW), TOTAL);
    }

    #[test]
    fn memory_is_capped_and_a_flood_does_not_free_a_blocked_address() {
        let start = Instant::now();
        let mut limiter = JoinLimiter::new(start);
        let guesser = ip("203.0.113.7");
        let late = start + WINDOW - Duration::from_secs(1);
        guess(&mut limiter, guesser, late, PER_ADDRESS);

        // The worst case: one full window just before the total starts again, one after.
        let mut most = 0;
        for n in 0..20_000 {
            let now = if n < 10_000 { late } else { start + WINDOW };
            guess(&mut limiter, stranger(n), now, 1);
            most = most.max(limiter.counts.len() as u32);
        }
        assert!((3 * TOTAL..=4 * TOTAL).contains(&most), "{most}");
        assert_eq!(guess(&mut limiter, guesser, start + WINDOW, 1), 0);

        // Right codes leave nothing behind, and old entries are dropped.
        let later = start + WINDOW * 3;
        let attempt = limiter.start_attempt(guesser, later).unwrap();
        limiter.code_was_right(attempt);
        assert!(limiter.counts.is_empty());
    }
}
