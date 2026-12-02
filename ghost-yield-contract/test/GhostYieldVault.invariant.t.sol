// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {GhostYieldVault} from "../src/GhostYieldVault.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

/// @dev Drives the vault with random sequences of user, keeper and owner actions.
contract VaultHandler is Test {
    GhostYieldVault public immutable vault;
    MockUSDC public immutable token;
    address public immutable owner;

    address[] public actors;

    // Ghost variables used to check conservation of reward funds.
    uint256 public ghostFunded;
    uint256 public ghostOwnerWithdrawn;

    constructor(GhostYieldVault vault_, MockUSDC token_, address owner_) {
        vault = vault_;
        token = token_;
        owner = owner_;
        for (uint256 i = 0; i < 5; i++) {
            address actor = makeAddr(string.concat("actor", vm.toString(i)));
            actors.push(actor);
            vm.prank(actor);
            token.approve(address(vault), type(uint256).max);
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function deposit(uint256 seed, uint256 amount) external {
        if (vault.paused()) return;
        address actor = _actor(seed);
        amount = bound(amount, 1, 1e27);
        token.mint(actor, amount);
        vm.prank(actor);
        vault.deposit(amount);
    }

    function withdraw(uint256 seed, uint256 amount) external {
        address actor = _actor(seed);
        uint256 balance = vault.balanceOf(actor);
        if (balance == 0) return;
        amount = bound(amount, 1, balance);
        vm.prank(actor);
        vault.withdraw(amount);
    }

    function withdrawAll(uint256 seed) external {
        address actor = _actor(seed);
        if (vault.balanceOf(actor) == 0) return;
        vm.prank(actor);
        vault.withdrawAll();
    }

    function emergencyWithdraw(uint256 seed) external {
        address actor = _actor(seed);
        if (vault.stakedBalance(actor) == 0) return;
        vm.prank(actor);
        vault.emergencyWithdraw();
    }

    function compound(uint256 seed, uint256 callerSeed) external {
        if (vault.paused()) return;
        vm.prank(_actor(callerSeed)); // anyone may compound for anyone
        vault.compound(_actor(seed));
    }

    function fundRewards(uint256 amount) external {
        amount = bound(amount, 1, 1e24);
        token.mint(address(this), amount);
        token.approve(address(vault), amount);
        vault.fundRewards(amount);
        ghostFunded += amount;
    }

    function withdrawUnallocated(uint256 amount) external {
        uint256 unallocated = vault.getVaultStats().unallocatedRewards;
        if (unallocated == 0) return;
        amount = bound(amount, 1, unallocated);
        vm.prank(owner);
        vault.withdrawUnallocatedRewards(owner, amount);
        ghostOwnerWithdrawn += amount;
    }

    function setApr(uint256 aprBps) external {
        aprBps = bound(aprBps, 0, vault.MAX_APR_BPS());
        vm.prank(owner);
        vault.setAprBps(aprBps);
    }

    function togglePause() external {
        bool paused = vault.paused(); // read first: a view call would consume the prank
        vm.prank(owner);
        if (paused) vault.unpause();
        else vault.pause();
    }

    function warp(uint256 dt) external {
        vm.warp(vm.getBlockTimestamp() + bound(dt, 0, 30 days));
    }
}

contract GhostYieldVaultInvariantTest is StdInvariant, Test {
    GhostYieldVault internal vault;
    MockUSDC internal token;
    VaultHandler internal handler;
    address internal owner = makeAddr("owner");

    function setUp() public {
        token = new MockUSDC();
        vault = new GhostYieldVault(token, 1_200, owner);
        handler = new VaultHandler(vault, token, owner);
        handler.fundRewards(1_000_000e18);
        targetContract(address(handler));
    }

    /// 1. Every token owed (principal + reserve) is held by the vault.
    function invariant_vaultIsSolvent() external view {
        assertGe(token.balanceOf(address(vault)), vault.totalPrincipal() + vault.rewardReserve());
    }

    /// 2. Rewards owed to depositors never exceed the funded reserve.
    function invariant_accruedRewardsWithinReserve() external view {
        assertLe(vault.accruedRewards(), vault.rewardReserve());
        assertLe(vault.getVaultStats().accruedRewards, vault.rewardReserve());
    }

    /// 3. The sum of individual claims is covered by what the vault has set aside.
    function invariant_claimsCoveredByAccruedRewards() external view {
        uint256 claims;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            claims += vault.pendingRewards(handler.actors(i));
        }
        assertLe(claims, vault.getVaultStats().accruedRewards);
    }

    /// 4. Per-user principal adds up to the total.
    function invariant_principalSumsToTotal() external view {
        uint256 sum;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            sum += vault.stakedBalance(handler.actors(i));
        }
        assertEq(sum, vault.totalPrincipal());
    }

    /// 5. Reward funds are conserved: funded = still in reserve + paid to users + reclaimed by owner.
    function invariant_rewardFundsAreConserved() external view {
        assertEq(
            handler.ghostFunded(),
            vault.rewardReserve() + vault.totalRewardsDistributed() + handler.ghostOwnerWithdrawn()
        );
    }

    /// 6. After any sequence of actions, every depositor can still exit in full.
    function afterInvariant() external {
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            address actor = handler.actors(i);
            uint256 owed = vault.balanceOf(actor);
            if (owed == 0) continue;
            uint256 before = token.balanceOf(actor);
            vm.prank(actor);
            vault.withdrawAll();
            assertEq(token.balanceOf(actor) - before, owed);
        }
        assertEq(vault.totalPrincipal(), 0);
        assertEq(token.balanceOf(address(vault)), vault.rewardReserve());
    }
}
