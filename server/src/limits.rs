//! Limits on how fast browsers can open connections and send messages.
//!
//! `Rooms` has its own limits on wrong codes, on creating rooms, on restarting games and on dings.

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
/// Open connections from one IPv4 /24 or IPv6 /48. One customer can own a whole /48.
const PER_NETWORK: usize = 100;
/// Open connections in all, so that they fit in the memory and in the limit on open files.
const TOTAL: usize = 500;

/// Feedback from one home.
const FEEDBACK: Limit = Limit {
    burst: 5,
    refill: Duration::from_secs(60),
};
/// Feedback from one IPv4 /24 or IPv6 /48, so that one customer can't soon fill the whole table.
const FEEDBACK_OF_NETWORK: Limit = Limit {
    burst: 20,
    refill: Duration::from_secs(60),
};

/// Counts the connections of each home, which is one IPv4 address or IPv6 /64, and network.
#[derive(Default)]
pub struct Doors {
    opening: HashMap<Prefix, Allowance>,
    /// By home and by network.
    feedback: HashMap<Prefix, Allowance>,
    /// Open connections, by home and by network. None are 0.
    open: HashMap<Prefix, usize>,
    total: usize,
}

impl Doors {
    /// Whether this address may open a connection. If so, call `close` when it has ended.
    pub fn open(&mut self, address: IpAddr, now: Instant) -> bool {
        let prefixes = prefixes(address);
        let [home, network] = prefixes.map(|prefix| self.open.get(&prefix).copied().unwrap_or(0));
        if home >= PER_HOME || network >= PER_NETWORK || self.total >= TOTAL {
            return false;
        }
        let opening = self.opening.entry(prefixes[0]);
        if !opening.or_insert(Allowance::new(now)).take(OPENING, now) {
            return false;
        }
        for prefix in prefixes {
            *self.open.entry(prefix).or_default() += 1;
        }
        self.total += 1;
        true
    }

    /// Whether this address may send feedback now. If so, it counts.
    pub fn feedback(&mut self, address: IpAddr, now: Instant) -> bool {
        let limits = [FEEDBACK, FEEDBACK_OF_NETWORK];
        prefixes(address)
            .into_iter()
            .zip(limits)
            .all(|(prefix, limit)| {
                let allowance = self.feedback.entry(prefix);
                allowance.or_insert(Allowance::new(now)).take(limit, now)
            })
    }

    pub fn close(&mut self, address: IpAddr) {
        for prefix in prefixes(address) {
            if let Some(open) = self.open.get_mut(&prefix) {
                *open -= 1;
                if *open == 0 {
                    self.open.remove(&prefix);
                }
            }
        }
        self.total -= 1;
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.open.is_empty() && self.total == 0
    }

    /// Forgets the allowances that are full again. Call this every minute.
    pub fn forget(&mut self, now: Instant) {
        for allowances in [&mut self.opening, &mut self.feedback] {
            allowances.retain(|_, allowance| allowance.full_at > now);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An address in this home of this network.
    fn address(network: u16, home: u16) -> IpAddr {
        IpAddr::from([0x2001, 0xdb8, network, home, 0, 0, 0, 1])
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
    fn no_home_or_network_can_take_every_connection() {
        let now = Instant::now();
        let mut doors = Doors::default();
        let mut open = |address, now| (0..100).filter(|_| doors.open(address, now)).count();
        assert_eq!(open(address(0, 0), now), PER_HOME);
        // Later its allowance is back, but its connections are still open.
        assert_eq!(open(address(0, 0), now + OPENING.refill * 100), 0);
        let neighbours: usize = (1..50).map(|n| open(address(0, n), now)).sum();
        assert_eq!(neighbours, PER_NETWORK - PER_HOME);
        let others: usize = (1..50).map(|n| open(address(n, 0), now)).sum();
        assert_eq!(others, TOTAL - PER_NETWORK);

        doors.close(address(0, 0));
        let soon = now + OPENING.refill / 2;
        assert!(
            !doors.open(address(0, 0), soon),
            "it opens too many too fast"
        );
        assert!(doors.open(address(0, 0), now + OPENING.refill));
    }

    #[test]
    fn no_home_or_network_can_flood_us_with_feedback() {
        let now = Instant::now();
        let mut doors = Doors::default();
        let mut send = |address, now| (0..50).filter(|_| doors.feedback(address, now)).count();
        assert_eq!(send(address(0, 0), now), 5);
        assert_eq!(send(address(0, 0), now + FEEDBACK.refill), 1);
        let neighbours: usize = (1..50).map(|n| send(address(0, n), now)).sum();
        assert!((10..20).contains(&neighbours), "{neighbours}");
        assert_eq!(send(address(1, 0), now), 5);
        doors.forget(now + FEEDBACK_OF_NETWORK.refill * 50);
        assert!(doors.feedback.is_empty());
    }

    #[test]
    fn nothing_is_remembered_for_long() {
        let now = Instant::now();
        let mut doors = Doors::default();
        for n in 0..1000 {
            assert!(doors.open(address(n, 0), now));
            doors.close(address(n, 0));
        }
        assert!(doors.is_empty());
        doors.forget(now + OPENING.refill / 2);
        assert_eq!(doors.opening.len(), 1000);
        doors.forget(now + OPENING.refill);
        assert!(doors.opening.is_empty());
    }
}
