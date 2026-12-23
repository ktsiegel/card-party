//! Limits on how fast browsers can open connections and send messages.
//!
//! `Rooms` has its own limits on wrong codes, on creating rooms and on restarting games.

use crate::join_limiter::{Prefix, prefixes};
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

/// Allows `burst` uses at once, and then one more every `refill`.
#[derive(Clone, Copy)]
pub struct Limit {
    pub burst: u32,
    pub refill: Duration,
}

/// How much of a limit is left, kept as the moment at which it is all back.
#[derive(Clone, Copy)]
pub struct Allowance {
    full_at: Instant,
}

impl Allowance {
    pub fn new(now: Instant) -> Self {
        Self { full_at: now }
    }

    /// How long until it can be used again, if it is used up.
    pub fn wait(&self, limit: Limit, now: Instant) -> Option<Duration> {
        let missing = self.full_at.saturating_duration_since(now);
        let wait = missing.saturating_sub(limit.refill * (limit.burst - 1));
        (!wait.is_zero()).then_some(wait)
    }

    /// Uses it once, or returns false if it is used up.
    pub fn take(&mut self, limit: Limit, now: Instant) -> bool {
        let allowed = self.wait(limit, now).is_none();
        if allowed {
            self.full_at = self.full_at.max(now) + limit.refill;
        }
        allowed
    }
}

/// Connections opened from one home. A browser opens one for each page, and again after each drop.
const OPENING: Limit = Limit {
    burst: 30,
    refill: Duration::from_secs(2),
};
/// Open connections from one home. Phones on one mobile network can share an address too.
const PER_HOME: usize = 30;
/// Open connections in all, so that they fit in the memory.
pub const TOTAL: usize = 500;
/// How many homes are remembered at most. Those without a connection are forgotten within minutes.
const HOMES: usize = 10_000;

struct Home {
    opening: Allowance,
    open: usize,
}

/// Counts the connections of each home, which is one IPv4 address or IPv6 /64.
#[derive(Default)]
pub struct Doors {
    homes: HashMap<Prefix, Home>,
    open: usize,
}

impl Doors {
    /// Whether this address may open a connection. If so, call `close` when it has ended.
    pub fn open(&mut self, address: IpAddr, now: Instant) -> bool {
        let [home, _] = prefixes(address);
        let known = self.homes.contains_key(&home);
        if self.open >= TOTAL || (!known && self.homes.len() >= HOMES) {
            return false;
        }
        let home = self.homes.entry(home).or_insert(Home {
            opening: Allowance::new(now),
            open: 0,
        });
        if home.open >= PER_HOME || !home.opening.take(OPENING, now) {
            return false;
        }
        home.open += 1;
        self.open += 1;
        true
    }

    pub fn close(&mut self, address: IpAddr) {
        let [home, _] = prefixes(address);
        if let Some(home) = self.homes.get_mut(&home) {
            home.open -= 1;
            self.open -= 1;
        }
    }

    /// Forgets the homes that would start afresh anyway. Call this every minute.
    pub fn forget(&mut self, now: Instant) {
        self.homes
            .retain(|_, home| home.open > 0 || home.opening.full_at > now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home(n: usize) -> IpAddr {
        IpAddr::from([0x2001, 0xdb8, (n >> 16) as u16, n as u16, 0, 0, 0, 1])
    }

    #[test]
    fn an_allowance_refills_one_at_a_time() {
        let limit = Limit {
            burst: 3,
            refill: Duration::from_secs(10),
        };
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let mut allowance = Allowance::new(start);
        let mut take = |seconds, tries| {
            let taken = (0..tries).filter(|_| allowance.take(limit, at(seconds)));
            (taken.count(), allowance.wait(limit, at(seconds)))
        };
        assert_eq!(take(0, 2), (2, None));
        assert_eq!(take(0, 5), (1, Some(Duration::from_secs(10))));
        assert_eq!(take(9, 5), (0, Some(Duration::from_secs(1))));
        assert_eq!(take(10, 5).0, 1);
        assert_eq!(take(30, 5).0, 2);
        assert_eq!(take(1000, 5).0, 3); // Never more than the burst.
    }

    #[test]
    fn one_home_cannot_take_every_connection() {
        let now = Instant::now();
        let mut doors = Doors::default();
        let mut open = |n, now| (0..100).filter(|_| doors.open(home(n), now)).count();
        assert_eq!(open(0, now), PER_HOME);
        // Later its allowance is back, but its connections are still open.
        assert_eq!(open(0, now + OPENING.refill * 100), 0);
        let others: usize = (1..100).map(|n| open(n, now)).sum();
        assert_eq!(others, TOTAL - PER_HOME);

        // An open connection isn't forgotten, however long it lasts.
        doors.forget(now + OPENING.refill * 100);
        assert!(!doors.open(home(0), now + OPENING.refill * 100));

        doors.close(home(0));
        assert!(!doors.open(home(0), now), "it opens too many too fast");
        assert!(doors.open(home(0), now + OPENING.refill));
    }

    #[test]
    fn a_flood_from_many_homes_is_capped_and_forgotten() {
        let now = Instant::now();
        let mut doors = Doors::default();
        for n in 0..2 * HOMES {
            if doors.open(home(n), now) {
                doors.close(home(n));
            }
        }
        assert_eq!((doors.homes.len(), doors.open), (HOMES, 0));
        doors.forget(now + OPENING.refill / 2);
        assert_eq!(doors.homes.len(), HOMES);
        doors.forget(now + OPENING.refill);
        assert!(doors.homes.is_empty());
    }
}
