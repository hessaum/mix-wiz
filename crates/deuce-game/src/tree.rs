//! Generic public-game-tree representation for vector CFR.
//!
//! The tree is deliberately abstract: it knows nothing about poker. A node is a
//! [`Decision`](NodeBody::Decision) (one player chooses among actions), a
//! [`Transition`](NodeBody::Transition) (a chance node that linearly remaps the
//! acting player's private-bucket space via a matrix — used for the draw), or a
//! [`Terminal`](NodeBody::Terminal) (payoff matrices over the two players'
//! private buckets). This same structure is used for the real 2-7 tree and for
//! the toy trees that validate the engine.
//!
//! Each node records the private-bucket dimension of each player (`space`) so the
//! engine can size its reach/value vectors. A `Transition` changes the acting
//! player's dimension from `space` to the child's `space`.

/// Index of a node within a [`Tree`].
pub type NodeId = usize;

/// A dense matrix stored row-major as `rows` vectors of length `cols`.
pub type Matrix = Vec<Vec<f64>>;

/// The body of a tree node.
#[derive(Clone, Debug)]
pub enum NodeBody {
    /// Player `player` chooses among `children.len()` actions.
    Decision {
        player: usize,
        children: Vec<NodeId>,
    },
    /// Chance node: linearly remaps `player`'s reach vector via `matrix`
    /// (`[from_dim][to_dim]`). Rows are the player's current buckets, columns the
    /// child's. Used for the draw (pre-bucket -> post-bucket transition).
    Transition {
        player: usize,
        matrix: Matrix,
        child: NodeId,
    },
    /// Terminal payoffs. `p0[b0][b1]` is player 0's payoff when players hold
    /// buckets `(b0, b1)`; `p1[b0][b1]` is player 1's. (Constant-sum games store
    /// the dead money split implicitly in these matrices.)
    Terminal { p0: Matrix, p1: Matrix },
}

/// One node: its per-player private dimension and its body.
#[derive(Clone, Debug)]
pub struct Node {
    /// Private-bucket dimension for each player at this node.
    pub space: [usize; 2],
    pub body: NodeBody,
    /// Optional debug label (e.g. the betting line); not used by the engine.
    pub label: String,
}

/// A public game tree plus the root reach (prior) vectors for each player.
#[derive(Clone, Debug)]
pub struct Tree {
    pub nodes: Vec<Node>,
    pub root: NodeId,
    /// Prior distribution over each player's root buckets (the deal).
    pub priors: [Vec<f64>; 2],
}

impl Tree {
    pub fn node(&self, id: NodeId) -> &Node {
        &self.nodes[id]
    }

    /// Number of decision nodes (handy for sizing solver tables / sanity checks).
    pub fn decision_count(&self) -> usize {
        self.nodes
            .iter()
            .filter(|n| matches!(n.body, NodeBody::Decision { .. }))
            .count()
    }

    /// Total info-set count = sum over decision nodes of the acting player's
    /// bucket dimension.
    pub fn infoset_count(&self) -> usize {
        self.nodes
            .iter()
            .map(|n| match &n.body {
                NodeBody::Decision { player, .. } => n.space[*player],
                _ => 0,
            })
            .sum()
    }
}

/// Builder helper that appends nodes and hands back their ids.
#[derive(Default)]
pub struct TreeArena {
    pub nodes: Vec<Node>,
}

impl TreeArena {
    pub fn new() -> TreeArena {
        TreeArena { nodes: Vec::new() }
    }

    pub fn push(&mut self, space: [usize; 2], body: NodeBody, label: impl Into<String>) -> NodeId {
        let id = self.nodes.len();
        self.nodes.push(Node {
            space,
            body,
            label: label.into(),
        });
        id
    }

    /// Reserve a placeholder node id whose body is filled in later (for forward
    /// references when wiring decision children).
    pub fn reserve(&mut self, space: [usize; 2], label: impl Into<String>) -> NodeId {
        self.push(
            space,
            NodeBody::Terminal {
                p0: Vec::new(),
                p1: Vec::new(),
            },
            label,
        )
    }

    pub fn set(&mut self, id: NodeId, space: [usize; 2], body: NodeBody) {
        self.nodes[id].space = space;
        self.nodes[id].body = body;
    }

    pub fn finish(self, root: NodeId, priors: [Vec<f64>; 2]) -> Tree {
        Tree {
            nodes: self.nodes,
            root,
            priors,
        }
    }
}
