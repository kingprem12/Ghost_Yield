// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "openzeppelin-contracts/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "openzeppelin-contracts/contracts/access/Ownable2Step.sol";
import {Pausable} from "openzeppelin-contracts/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol";
import {Math} from "openzeppelin-contracts/contracts/utils/math/Math.sol";

/// @title GhostYieldVault
/// @notice Single-asset savings vault that pays a simulated, fixed-APR yield out of an explicitly
///         funded reward reserve. Built for test tokens; it is not a real investment product.
///
/// @dev Accounting model
///  * Every depositor has a `principal`: deposits plus compounded rewards, minus withdrawals.
///  * Rewards accrue through a global `rewardIndex` (rewards per unit of principal, scaled by
///    `INDEX_SCALE`). Over `dt` seconds the vault owes
///        owed = totalPrincipal * aprBps * dt / (BPS * SECONDS_PER_YEAR)
///    (simple interest between compounding events), **capped by the unallocated reserve**.
///    A user's pending reward is `principal * (rewardIndex - indexSnapshot) / INDEX_SCALE`.
///  * Realizing rewards ("compounding") moves tokens from `rewardReserve` into the user's principal.
///  * Rounding always favours the vault: user rewards round down, allocations round up. Together
///    with the reserve cap this guarantees the solvency invariants below.
///
/// Invariants (enforced by the invariant test suite):
///  1. asset.balanceOf(vault) >= totalPrincipal + rewardReserve
///  2. accruedRewards <= rewardReserve
///  3. sum of every user's pendingRewards <= accruedRewards (as of now)
///  4. every depositor can always withdraw principal + pending rewards
///
/// Pause semantics: pausing stops deposits and compounding. Withdrawals and `emergencyWithdraw`
/// are never paused, so the owner cannot trap user funds.
contract GhostYieldVault is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Basis-point denominator (10_000 = 100%).
    uint256 public constant BPS = 10_000;
    /// @notice Length of a year used for accrual.
    uint256 public constant SECONDS_PER_YEAR = 365 days;
    /// @notice Upper bound for the simulated APR (1_000%) so a typo cannot create absurd obligations.
    uint256 public constant MAX_APR_BPS = 100_000;
    /// @notice Fixed-point precision of `rewardIndex` (27 decimals).
    uint256 public constant INDEX_SCALE = 1e27;

    struct Position {
        uint256 principal; // deposits + compounded rewards - withdrawals
        uint256 indexSnapshot; // rewardIndex when rewards were last realized for this user
        uint256 rewardsEarned; // lifetime rewards realized into principal
        uint256 lastUpdate; // timestamp of the last change to this position
    }

    struct PositionView {
        uint256 principal;
        uint256 pendingRewards;
        uint256 rewardsEarned;
        uint256 lastUpdate;
    }

    struct VaultStats {
        uint256 totalPrincipal; // owed to depositors as principal
        uint256 rewardReserve; // funded rewards not yet moved into any principal (includes accruedRewards)
        uint256 accruedRewards; // rewards earned by depositors but not yet realized, as of now
        uint256 unallocatedRewards; // reserve still available to fund future accrual
        uint256 totalRewardsDistributed; // lifetime rewards realized into principals
        uint256 assetBalance; // actual token balance held by the vault
        uint256 aprBps; // simulated annual rate in basis points
        uint256 rewardsPerSecond; // current accrual speed at today's TVL (0 when the reserve is exhausted)
        uint256 runwaySeconds; // time until the unallocated reserve runs out at today's TVL and APR
        uint256 lastAccrualTime;
        bool paused;
    }

    IERC20 public immutable asset;

    uint256 public aprBps;
    uint256 public rewardIndex;
    uint256 public lastAccrualTime;

    uint256 public totalPrincipal;
    uint256 public rewardReserve;
    uint256 public accruedRewards;
    uint256 public totalRewardsDistributed;

    mapping(address => Position) private _positions;

    error ZeroAddress();
    error InvalidAsset(address asset);
    error ZeroAmount();
    error NothingToWithdraw();
    error InsufficientBalance(uint256 requested, uint256 available);
    error AprTooHigh(uint256 aprBps, uint256 maxAprBps);
    error InsufficientUnallocatedRewards(uint256 requested, uint256 available);
    error UnexpectedTransferAmount(uint256 expected, uint256 received);

    event Deposited(address indexed user, uint256 amount, uint256 newPrincipal);
    event Withdrawn(address indexed user, uint256 amount, uint256 newPrincipal);
    event Compounded(address indexed user, uint256 reward, uint256 newPrincipal);
    event EmergencyWithdrawn(address indexed user, uint256 amount, uint256 forfeitedRewards);
    event RewardsFunded(address indexed funder, uint256 amount, uint256 newRewardReserve);
    event UnallocatedRewardsWithdrawn(address indexed to, uint256 amount, uint256 newRewardReserve);
    event AprUpdated(uint256 previousAprBps, uint256 newAprBps);

    constructor(IERC20 asset_, uint256 aprBps_, address initialOwner) Ownable(initialOwner) {
        if (address(asset_) == address(0)) revert ZeroAddress();
        if (address(asset_).code.length == 0) revert InvalidAsset(address(asset_));
        if (aprBps_ > MAX_APR_BPS) revert AprTooHigh(aprBps_, MAX_APR_BPS);
        asset = asset_;
        aprBps = aprBps_;
        lastAccrualTime = block.timestamp;
        emit AprUpdated(0, aprBps_);
    }

    // ---------------------------------------------------------------------------------------------
    // User actions
    // ---------------------------------------------------------------------------------------------

    /// @notice Deposit `amount` of the asset. Pending rewards are compounded first.
    function deposit(uint256 amount) external nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        _accrue();
        Position storage p = _positions[msg.sender];
        _realize(msg.sender, p);
        p.principal += amount;
        p.lastUpdate = block.timestamp;
        totalPrincipal += amount;
        _pullExact(msg.sender, amount);
        emit Deposited(msg.sender, amount, p.principal);
    }

    /// @notice Withdraw `amount`. Pending rewards are compounded first, so they can be withdrawn too.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _accrue();
        Position storage p = _positions[msg.sender];
        _realize(msg.sender, p);
        _withdrawRealized(p, amount);
    }

    /// @notice Withdraw the whole position (principal + pending rewards). Avoids rounding dust.
    function withdrawAll() external nonReentrant returns (uint256 amount) {
        _accrue();
        Position storage p = _positions[msg.sender];
        _realize(msg.sender, p);
        amount = p.principal;
        if (amount == 0) revert NothingToWithdraw();
        _withdrawRealized(p, amount);
    }

    /// @notice Compound `user`'s pending rewards into their principal. Anyone may call this: it can
    ///         only ever increase `user`'s own balance, which makes it safe for keepers and for the
    ///         Ghost Operator.
    function compound(address user) external nonReentrant whenNotPaused returns (uint256 reward) {
        if (user == address(0)) revert ZeroAddress();
        _accrue();
        Position storage p = _positions[user];
        reward = _realize(user, p);
        if (reward != 0) p.lastUpdate = block.timestamp;
    }

    /// @notice Exit path that does not depend on reward accounting: returns the caller's principal
    ///         and forfeits unrealized rewards (they go back to the unallocated reserve).
    function emergencyWithdraw() external nonReentrant returns (uint256 amount) {
        Position storage p = _positions[msg.sender];
        amount = p.principal;
        if (amount == 0) revert NothingToWithdraw();

        uint256 index = rewardIndex;
        uint256 forfeited = Math.mulDiv(amount, index - p.indexSnapshot, INDEX_SCALE);
        if (forfeited > accruedRewards) forfeited = accruedRewards;
        accruedRewards -= forfeited;

        totalPrincipal -= amount;
        p.principal = 0;
        p.indexSnapshot = index;
        p.lastUpdate = block.timestamp;

        asset.safeTransfer(msg.sender, amount);
        emit EmergencyWithdrawn(msg.sender, amount, forfeited);
    }

    // ---------------------------------------------------------------------------------------------
    // Reward funding and administration
    // ---------------------------------------------------------------------------------------------

    /// @notice Add `amount` to the reward reserve. Anyone may fund rewards. Funding is never
    ///         retroactive: time that passed while the reserve was empty earns nothing.
    function fundRewards(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _accrue();
        rewardReserve += amount;
        _pullExact(msg.sender, amount);
        emit RewardsFunded(msg.sender, amount, rewardReserve);
    }

    /// @notice Owner can reclaim reserve that is not owed to anyone. Principal and accrued rewards
    ///         are never withdrawable by the owner.
    function withdrawUnallocatedRewards(address to, uint256 amount) external nonReentrant onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        _accrue();
        uint256 unallocated = rewardReserve - accruedRewards;
        if (amount > unallocated) revert InsufficientUnallocatedRewards(amount, unallocated);
        rewardReserve -= amount;
        asset.safeTransfer(to, amount);
        emit UnallocatedRewardsWithdrawn(to, amount, rewardReserve);
    }

    /// @notice Change the simulated APR. Rewards up to now are accrued at the previous rate first.
    function setAprBps(uint256 newAprBps) external onlyOwner {
        if (newAprBps > MAX_APR_BPS) revert AprTooHigh(newAprBps, MAX_APR_BPS);
        _accrue();
        uint256 previous = aprBps;
        aprBps = newAprBps;
        emit AprUpdated(previous, newAprBps);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    /// @notice Rewards `user` would receive if they compounded now.
    function pendingRewards(address user) public view returns (uint256) {
        Position storage p = _positions[user];
        if (p.principal == 0) return 0;
        (uint256 indexDelta, uint256 allocated) = _accrualFor(block.timestamp - lastAccrualTime);
        uint256 reward = Math.mulDiv(p.principal, rewardIndex + indexDelta - p.indexSnapshot, INDEX_SCALE);
        uint256 owed = accruedRewards + allocated;
        return reward > owed ? owed : reward;
    }

    /// @notice Principal plus pending rewards: what `withdrawAll` would pay out now.
    function balanceOf(address user) external view returns (uint256) {
        return _positions[user].principal + pendingRewards(user);
    }

    function getPosition(address user) external view returns (PositionView memory) {
        Position storage p = _positions[user];
        return PositionView({
            principal: p.principal,
            pendingRewards: pendingRewards(user),
            rewardsEarned: p.rewardsEarned,
            lastUpdate: p.lastUpdate
        });
    }

    function getVaultStats() external view returns (VaultStats memory s) {
        (, uint256 allocated) = _accrualFor(block.timestamp - lastAccrualTime);
        uint256 principal = totalPrincipal;
        s.totalPrincipal = principal;
        s.rewardReserve = rewardReserve;
        s.accruedRewards = accruedRewards + allocated;
        s.unallocatedRewards = rewardReserve - s.accruedRewards;
        s.totalRewardsDistributed = totalRewardsDistributed;
        s.assetBalance = asset.balanceOf(address(this));
        s.aprBps = aprBps;
        uint256 emission = principal * aprBps; // reward units per (BPS * year)
        if (emission != 0 && s.unallocatedRewards != 0) {
            s.rewardsPerSecond = emission / (BPS * SECONDS_PER_YEAR);
            s.runwaySeconds = Math.mulDiv(s.unallocatedRewards, BPS * SECONDS_PER_YEAR, emission);
        } else if (emission == 0) {
            s.runwaySeconds = type(uint256).max;
        }
        s.lastAccrualTime = lastAccrualTime;
        s.paused = paused();
    }

    /// @notice v1-compatible alias for the principal of `user`.
    function stakedBalance(address user) external view returns (uint256) {
        return _positions[user].principal;
    }

    /// @notice v1-compatible alias for `pendingRewards`.
    function pendingYield(address user) external view returns (uint256) {
        return pendingRewards(user);
    }

    // ---------------------------------------------------------------------------------------------
    // Internal accounting
    // ---------------------------------------------------------------------------------------------

    function _accrue() internal {
        // Time-based accrual is the point of the vault. Sequencer timestamp drift is bounded to
        // seconds, which moves rewards by a negligible amount and never past the reserve cap.
        uint256 elapsed = block.timestamp - lastAccrualTime;
        // forge-lint: disable-next-line(block-timestamp)
        if (elapsed == 0) return;
        (uint256 indexDelta, uint256 allocated) = _accrualFor(elapsed);
        lastAccrualTime = block.timestamp;
        if (indexDelta != 0) {
            rewardIndex += indexDelta;
            accruedRewards += allocated;
        }
    }

    /// @dev Index growth and reserve allocation for `elapsed` seconds at the current TVL and APR.
    ///      `allocated` = ceil(indexDelta * totalPrincipal / INDEX_SCALE) <= owed <= unallocated reserve.
    function _accrualFor(uint256 elapsed) internal view returns (uint256 indexDelta, uint256 allocated) {
        uint256 principal = totalPrincipal;
        uint256 rate = aprBps;
        if (elapsed == 0 || principal == 0 || rate == 0) return (0, 0);
        uint256 unallocated = rewardReserve - accruedRewards;
        if (unallocated == 0) return (0, 0);
        uint256 owed = Math.mulDiv(principal, rate * elapsed, BPS * SECONDS_PER_YEAR);
        if (owed > unallocated) owed = unallocated;
        indexDelta = Math.mulDiv(owed, INDEX_SCALE, principal);
        allocated = Math.mulDiv(indexDelta, principal, INDEX_SCALE, Math.Rounding.Ceil);
    }

    /// @dev Moves `user`'s pending rewards from the reserve into their principal.
    function _realize(address user, Position storage p) internal returns (uint256 reward) {
        uint256 index = rewardIndex;
        uint256 principal = p.principal;
        if (principal != 0) {
            reward = Math.mulDiv(principal, index - p.indexSnapshot, INDEX_SCALE);
            // Unreachable while the invariants hold; keeps withdrawals live if they ever did not.
            if (reward > accruedRewards) reward = accruedRewards;
            if (reward != 0) {
                accruedRewards -= reward;
                rewardReserve -= reward;
                totalRewardsDistributed += reward;
                totalPrincipal += reward;
                principal += reward;
                p.principal = principal;
                p.rewardsEarned += reward;
                emit Compounded(user, reward, principal);
            }
        }
        p.indexSnapshot = index;
    }

    function _withdrawRealized(Position storage p, uint256 amount) internal {
        uint256 principal = p.principal;
        if (amount > principal) revert InsufficientBalance(amount, principal);
        principal -= amount;
        p.principal = principal;
        p.lastUpdate = block.timestamp;
        totalPrincipal -= amount;
        asset.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount, principal);
    }

    /// @dev Pulls exactly `amount` from `from`; rejects fee-on-transfer or otherwise lossy tokens.
    function _pullExact(address from, uint256 amount) internal {
        uint256 balanceBefore = asset.balanceOf(address(this));
        asset.safeTransferFrom(from, address(this), amount);
        uint256 received = asset.balanceOf(address(this)) - balanceBefore;
        if (received != amount) revert UnexpectedTransferAmount(amount, received);
    }
}
