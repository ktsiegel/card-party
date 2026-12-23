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
//! For C13 (rooms), because the limits below only work if codes are hard to guess:
//! - Codes need at least 6 characters from about 31, chosen by a secure random source.
//! - Cap the number of live rooms. Each one makes a guess more likely to be right.
//!
//! For C15 (live server):
//! - Anything that reveals whether a code exists goes through here, invite links
//!   included. A code is right if its room exists, even if it is full or has started.
//! - A reconnecting player may skip this only if the answer reveals nothing about codes.
//!   Either find the seat by its token alone, or answer an unknown room and a wrong token
//!   identically. Otherwise, made-up tokens would allow unlimited guessing.
//! - Behind Fly.io's proxy, the player's address is in the `Fly-Client-IP` header. Trust
//!   it only from that proxy. If it is missing, repeated or not an address, refuse the
//!   join: the connection's own address is the proxy's, which all players share.
//! - It is unconfirmed that Fly.io overwrites a `Fly-Client-IP` sent by the player. Test
//!   that on the deployed app with a forged header.
//! - `Rooms` has the limiter and uses it for every join. Read the clock while holding its lock.

use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

/// How long wrong codes stay counted. All counts restart together when it ends.
pub const WINDOW: Duration = Duration::from_secs(10 * 60);
/// Wrong codes from one IPv4 address or IPv6 /64, which is one home. Five players can
/// make five typos each and still have room to join together. A guesser locks out anyone
/// sharing their address, such as phones on one mobile carrier, until the window ends.
pub const PER_ADDRESS: u32 = 30;
/// Wrong codes from one IPv4 /24 or IPv6 /48. One customer can own a whole /48, so
/// without this they could use up `TOTAL` alone. Guessers on four addresses in a /24 lock
/// out the rest of it, such as their neighbours, until the window ends.
pub const PER_NETWORK: u32 = 100;
/// Wrong codes from everyone. Guessers on 10 or more networks can use this up and lock
/// out all new joins until the window ends, and can do so again in the next one.
pub const TOTAL: u32 = 1000;

/// An IPv6 prefix and its length. IPv4 is stored in its IPv4-mapped form.
pub(crate) type Prefix = (u128, u32);

/// An attempt that may go ahead. It can't be copied, so it can't be refunded twice.
#[derive(Debug)]
pub struct Attempt {
    prefixes: [Prefix; 2],
    window_start: Instant,
}

/// The attempt must be refused without saying whether its code is right.
#[derive(Debug, PartialEq, Eq)]
pub struct Blocked {
    pub retry_after: Duration,
}

#[derive(Debug)]
pub struct JoinLimiter {
    window_start: Instant,
    total: u32,
    /// Holds at most `2 * TOTAL` entries, so none is ever evicted: an entry needs an
    /// attempt that is in `total`, and an attempt adds at most two.
    counts: HashMap<Prefix, u32>,
}

impl JoinLimiter {
    pub fn new(now: Instant) -> Self {
        Self {
            window_start: now,
            total: 0,
            counts: HashMap::new(),
        }
    }

    /// Call before looking up the code. A blocked attempt isn't counted, so an address
    /// that keeps trying doesn't use up the shared limits.
    pub fn start_attempt(&mut self, address: IpAddr, now: Instant) -> Result<Attempt, Blocked> {
        if now.saturating_duration_since(self.window_start) >= WINDOW {
            *self = Self::new(now);
        }

        let prefixes = prefixes(address);
        let [home, network] = prefixes.map(|prefix| self.counts.get(&prefix).copied().unwrap_or(0));
        if home >= PER_ADDRESS || network >= PER_NETWORK || self.total >= TOTAL {
            let elapsed = now.saturating_duration_since(self.window_start);
            return Err(Blocked {
                retry_after: WINDOW - elapsed,
            });
        }

        self.total += 1;
        for prefix in prefixes {
            *self.counts.entry(prefix).or_default() += 1;
        }
        Ok(Attempt {
            prefixes,
            window_start: self.window_start,
        })
    }

    /// Takes a right code off the count. It leaves earlier wrong codes counted, so an
    /// attacker can't clear them by joining a room of their own.
    pub fn code_was_right(&mut self, attempt: Attempt) {
        if attempt.window_start != self.window_start {
            return; // Its count is already gone.
        }
        self.total -= 1;
        for prefix in attempt.prefixes {
            if let Some(count) = self.counts.get_mut(&prefix) {
                *count -= 1;
                if *count == 0 {
                    self.counts.remove(&prefix);
                }
            }
        }
    }
}

/// The home that an address belongs to.
pub(crate) fn home(address: IpAddr) -> Prefix {
    prefixes(address)[0]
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
        assert_eq!(limiter.total, PER_ADDRESS);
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
    fn right_codes_are_free_and_leave_nothing_behind() {
        let now = Instant::now();
        let mut limiter = JoinLimiter::new(now);
        for n in 0..2 * TOTAL {
            let attempt = limiter.start_attempt(stranger(n), now).unwrap();
            limiter.code_was_right(attempt);
        }
        assert!(limiter.counts.is_empty());
    }

    #[test]
    fn a_flood_is_capped_in_memory_and_does_not_free_a_blocked_address() {
        let now = Instant::now();
        let mut limiter = JoinLimiter::new(now);
        let guesser = ip("203.0.113.7");
        guess(&mut limiter, guesser, now, PER_ADDRESS);
        for n in 0..5000 {
            guess(&mut limiter, stranger(n), now, 1);
        }
        // The guesser has 2 entries, and each stranger let through has 2 more.
        let expected = 2 + 2 * (TOTAL - PER_ADDRESS);
        assert_eq!(limiter.counts.len() as u32, expected);
        assert_eq!(limiter.counts[&prefixes(guesser)[0]], PER_ADDRESS);
        assert_eq!(guess(&mut limiter, guesser, now, 1), 0);
    }
}
