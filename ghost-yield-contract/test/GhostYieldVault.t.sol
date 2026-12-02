// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "openzeppelin-contracts/contracts/interfaces/draft-IERC6093.sol";
import {Ownable} from "openzeppelin-contracts/contracts/access/Ownable.sol";
import {Pausable} from "openzeppelin-contracts/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol";
import {GhostYieldVault} from "../src/GhostYieldVault.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {FeeOnTransferToken} from "./mocks/FeeOnTransferToken.sol";
import {ReentrantToken, IVaultLike} from "./mocks/ReentrantToken.sol";

contract GhostYieldVaultTest is Test {
    MockUSDC internal token;
    GhostYieldVault internal vault;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal keeper = makeAddr("keeper");

    uint256 internal constant APR = 1_200; // 12% simulated APR
    uint256 internal constant RESERVE = 1_000_000e18;
    uint256 internal constant WALLET = 1_000_000e18;
    uint256 internal constant YEAR = 365 days;

    event Deposited(address indexed user, uint256 amount, uint256 newPrincipal);
    event Withdrawn(address indexed user, uint256 amount, uint256 newPrincipal);
    event Compounded(address indexed user, uint256 reward, uint256 newPrincipal);
    event EmergencyWithdrawn(address indexed user, uint256 amount, uint256 forfeitedRewards);
    event RewardsFunded(address indexed funder, uint256 amount, uint256 newRewardReserve);
    event AprUpdated(uint256 previousAprBps, uint256 newAprBps);

    function setUp() public {
        token = new MockUSDC();
        vault = new GhostYieldVault(token, APR, owner);
        _fund(owner, RESERVE);
        _setUpUser(alice);
        _setUpUser(bob);
    }

    // ------------------------------------------------------------------ helpers

    function _setUpUser(address user) internal {
        token.mint(user, WALLET);
        vm.prank(user);
        token.approve(address(vault), type(uint256).max);
    }

    function _fund(address funder, uint256 amount) internal {
        token.mint(funder, amount);
        vm.startPrank(funder);
        token.approve(address(vault), amount);
        vault.fundRewards(amount);
        vm.stopPrank();
    }

    function _deposit(address user, uint256 amount) internal {
        vm.prank(user);
        vault.deposit(amount);
    }

    /// @dev Simple interest owed for one accrual period, exactly as documented.
    function _owed(uint256 principal, uint256 apr, uint256 dt) internal pure returns (uint256) {
        return principal * apr * dt / (10_000 * YEAR);
    }

    // ------------------------------------------------------------------ deployment

    function test_constructor_setsInitialState() external view {
        assertEq(address(vault.asset()), address(token));
        assertEq(vault.aprBps(), APR);
        assertEq(vault.owner(), owner);
        assertEq(vault.lastAccrualTime(), block.timestamp);
        assertEq(vault.rewardReserve(), RESERVE);
    }

    function test_constructor_revertsOnZeroAsset() external {
        vm.expectRevert(GhostYieldVault.ZeroAddress.selector);
        new GhostYieldVault(IERC20(address(0)), APR, owner);
    }

    function test_constructor_revertsOnNonContractAsset() external {
        address eoa = makeAddr("eoa");
        vm.expectRevert(abi.encodeWithSelector(GhostYieldVault.InvalidAsset.selector, eoa));
        new GhostYieldVault(IERC20(eoa), APR, owner);
    }

    function test_constructor_revertsOnAprAboveMax() external {
        uint256 maxApr = vault.MAX_APR_BPS();
        vm.expectRevert(abi.encodeWithSelector(GhostYieldVault.AprTooHigh.selector, maxApr + 1, maxApr));
        new GhostYieldVault(token, maxApr + 1, owner);
    }

    function test_constructor_revertsOnZeroOwner() external {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new GhostYieldVault(token, APR, address(0));
    }

    // ------------------------------------------------------------------ deposits

    function test_deposit_updatesPositionAndTotals() external {
        vm.expectEmit(address(vault));
        emit Deposited(alice, 1_000e18, 1_000e18);
        _deposit(alice, 1_000e18);

        GhostYieldVault.PositionView memory p = vault.getPosition(alice);
        assertEq(p.principal, 1_000e18);
        assertEq(p.pendingRewards, 0);
        assertEq(p.lastUpdate, block.timestamp);
        assertEq(vault.totalPrincipal(), 1_000e18);
        assertEq(token.balanceOf(address(vault)), RESERVE + 1_000e18);
        assertEq(token.balanceOf(alice), WALLET - 1_000e18);
    }

    function test_deposit_revertsOnZeroAmount() external {
        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.ZeroAmount.selector);
        vault.deposit(0);
    }

    function test_deposit_revertsOnInsufficientBalance() external {
        address poor = makeAddr("poor");
        vm.startPrank(poor);
        token.approve(address(vault), 1e18);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, poor, 0, 1e18));
        vault.deposit(1e18);
        vm.stopPrank();
    }

    function test_deposit_revertsOnInsufficientAllowance() external {
        address user = makeAddr("noAllowance");
        token.mint(user, 10e18);
        vm.prank(user);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(vault), 0, 10e18)
        );
        vault.deposit(10e18);
    }

    function test_deposit_compoundsPendingRewardsFirst() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR / 2);
        uint256 reward = _owed(10_000e18, APR, YEAR / 2); // 600e18

        vm.expectEmit(address(vault));
        emit Compounded(alice, reward, 10_000e18 + reward);
        _deposit(alice, 1_000e18);

        assertEq(vault.stakedBalance(alice), 11_000e18 + reward);
        assertEq(vault.pendingRewards(alice), 0);
    }

    function test_deposit_rejectsFeeOnTransferToken() external {
        FeeOnTransferToken feeToken = new FeeOnTransferToken();
        GhostYieldVault feeVault = new GhostYieldVault(feeToken, APR, owner);
        feeToken.mint(alice, 100e18);
        vm.startPrank(alice);
        feeToken.approve(address(feeVault), 100e18);
        vm.expectRevert(abi.encodeWithSelector(GhostYieldVault.UnexpectedTransferAmount.selector, 100e18, 99e18));
        feeVault.deposit(100e18);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ yield accrual

    function test_pendingRewards_matchesAprAfterOneYear() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);
        assertEq(vault.pendingRewards(alice), 1_200e18); // exactly 12%
        assertEq(vault.balanceOf(alice), 11_200e18);
    }

    function test_pendingRewards_zeroWithoutTimeOrPrincipal() external {
        assertEq(vault.pendingRewards(alice), 0);
        _deposit(alice, 1_000e18);
        assertEq(vault.pendingRewards(alice), 0);
    }

    function test_pendingRewards_zeroWhenAprIsZero() external {
        vm.prank(owner);
        vault.setAprBps(0);
        _deposit(alice, 1_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);
        assertEq(vault.pendingRewards(alice), 0);
    }

    function testFuzz_pendingRewards_followsFormula(uint256 principal, uint256 dt) external {
        principal = bound(principal, 1e6, WALLET);
        dt = bound(dt, 0, 10 * YEAR);
        _deposit(alice, principal);
        vm.warp(vm.getBlockTimestamp() + dt);

        uint256 expected = _owed(principal, APR, dt);
        if (expected > RESERVE) expected = RESERVE;
        // The index rounds down; a single user can lose at most 1 wei per accrual step.
        assertApproxEqAbs(vault.pendingRewards(alice), expected, 1);
        assertLe(vault.pendingRewards(alice), expected);
    }

    function testFuzz_twoUsersEarnProRata(uint256 a, uint256 b, uint256 dt) external {
        a = bound(a, 1e12, WALLET);
        b = bound(b, 1e12, WALLET);
        dt = bound(dt, 1, YEAR);
        _deposit(alice, a);
        _deposit(bob, b);
        vm.warp(vm.getBlockTimestamp() + dt);

        assertApproxEqAbs(vault.pendingRewards(alice), _owed(a, APR, dt), 2);
        assertApproxEqAbs(vault.pendingRewards(bob), _owed(b, APR, dt), 2);
        assertLe(vault.pendingRewards(alice) + vault.pendingRewards(bob), vault.getVaultStats().accruedRewards);
    }

    function test_setApr_accruesAtPreviousRateFirst() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR / 2);

        vm.expectEmit(address(vault));
        emit AprUpdated(APR, 2 * APR);
        vm.prank(owner);
        vault.setAprBps(2 * APR);

        vm.warp(vm.getBlockTimestamp() + YEAR / 2);
        // half a year at 12% (600) + half a year at 24% (1,200)
        assertEq(vault.pendingRewards(alice), 1_800e18);
    }

    function test_setApr_revertsAboveMax() external {
        uint256 maxApr = vault.MAX_APR_BPS();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(GhostYieldVault.AprTooHigh.selector, maxApr + 1, maxApr));
        vault.setAprBps(maxApr + 1);
    }

    // ------------------------------------------------------------------ compounding

    function test_compound_movesRewardsIntoPrincipal() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);

        vm.expectEmit(address(vault));
        emit Compounded(alice, 1_200e18, 11_200e18);
        vm.prank(keeper); // anyone may compound for a user; it can only help them
        uint256 reward = vault.compound(alice);

        assertEq(reward, 1_200e18);
        assertEq(vault.stakedBalance(alice), 11_200e18);
        assertEq(vault.pendingRewards(alice), 0);
        assertEq(vault.getPosition(alice).rewardsEarned, 1_200e18);
        assertEq(vault.totalRewardsDistributed(), 1_200e18);
        assertEq(vault.rewardReserve(), RESERVE - 1_200e18);
        assertEq(vault.totalPrincipal(), 11_200e18);
    }

    function test_compound_isNotDoubleCounted() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + 30 days);
        uint256 first = vault.compound(alice);
        uint256 second = vault.compound(alice);

        assertGt(first, 0);
        assertEq(second, 0);
        assertEq(vault.totalRewardsDistributed(), first);
        assertEq(vault.stakedBalance(alice), 10_000e18 + first);
    }

    function test_compound_withoutRewardsDoesNotEmit() external {
        _deposit(alice, 1_000e18);
        vm.recordLogs();
        vault.compound(alice);
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_compound_revertsOnZeroAddress() external {
        vm.expectRevert(GhostYieldVault.ZeroAddress.selector);
        vault.compound(address(0));
    }

    function test_multipleCompounds_followDiscreteCompoundingFormula() external {
        uint256 principal = 10_000e18;
        _deposit(alice, principal);

        uint256 expected = principal;
        uint256 period = YEAR / 12;
        for (uint256 i = 0; i < 12; i++) {
            vm.warp(vm.getBlockTimestamp() + period);
            vault.compound(alice);
            expected += _owed(expected, APR, period);
        }

        // Matches monthly compounding (P * (1 + r/12)^12) up to index rounding.
        assertApproxEqAbs(vault.stakedBalance(alice), expected, 12);
    }

    function test_compoundingBeatsSimpleInterest() external {
        _deposit(alice, 10_000e18);
        _deposit(bob, 10_000e18);
        for (uint256 i = 0; i < 12; i++) {
            vm.warp(vm.getBlockTimestamp() + YEAR / 12);
            vault.compound(alice);
        }

        assertApproxEqAbs(vault.balanceOf(bob), 11_200e18, 12); // simple interest, never compounded
        assertGt(vault.balanceOf(alice), vault.balanceOf(bob)); // ~11,268.25 with monthly compounding
        assertApproxEqRel(vault.balanceOf(alice), 11_268.25e18, 1e14);
    }

    // ------------------------------------------------------------------ withdrawals

    function test_withdraw_partial() external {
        _deposit(alice, 1_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR); // +120

        vm.expectEmit(address(vault));
        emit Withdrawn(alice, 500e18, 620e18);
        vm.prank(alice);
        vault.withdraw(500e18);

        assertEq(vault.stakedBalance(alice), 620e18);
        assertEq(vault.pendingRewards(alice), 0);
        assertEq(token.balanceOf(alice), WALLET - 1_000e18 + 500e18);
    }

    function test_withdraw_remainderKeepsAccruing() external {
        _deposit(alice, 1_000e18);
        vm.prank(alice);
        vault.withdraw(600e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);
        assertEq(vault.pendingRewards(alice), 48e18); // 12% of the remaining 400
    }

    function test_withdraw_revertsWhenExceedingBalance() external {
        _deposit(alice, 1_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR); // balance becomes 1,120
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GhostYieldVault.InsufficientBalance.selector, 1_121e18, 1_120e18));
        vault.withdraw(1_121e18);
    }

    function test_withdraw_revertsOnZeroAmount() external {
        _deposit(alice, 1_000e18);
        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.ZeroAmount.selector);
        vault.withdraw(0);
    }

    function test_withdrawAll_paysPrincipalPlusRewards() external {
        _deposit(alice, 1_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);

        vm.prank(alice);
        uint256 paid = vault.withdrawAll();

        assertEq(paid, 1_120e18);
        assertEq(token.balanceOf(alice), WALLET + 120e18);
        assertEq(vault.balanceOf(alice), 0);
        assertEq(vault.totalPrincipal(), 0);

        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.NothingToWithdraw.selector);
        vault.withdrawAll();
    }

    // ------------------------------------------------------------------ liquidity and solvency

    /// Regression test for audit finding C-1: in v1 the first withdrawer was paid out of the second
    /// depositor's principal. Both depositors must now be able to exit in full.
    function test_regression_everyDepositorCanExit() external {
        _deposit(alice, 100e18);
        _deposit(bob, 100e18);
        vm.warp(vm.getBlockTimestamp() + 10 * YEAR);

        vm.prank(alice);
        uint256 alicePaid = vault.withdrawAll();
        vm.prank(bob);
        uint256 bobPaid = vault.withdrawAll();

        assertEq(alicePaid, 220e18);
        assertEq(bobPaid, 220e18);
        assertEq(token.balanceOf(address(vault)), vault.rewardReserve());
    }

    function test_unfundedVault_paysNoRewardsButReturnsPrincipal() external {
        GhostYieldVault unfunded = new GhostYieldVault(token, APR, owner);
        vm.startPrank(alice);
        token.approve(address(unfunded), type(uint256).max);
        unfunded.deposit(100e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);
        assertEq(unfunded.pendingRewards(alice), 0);
        assertEq(unfunded.withdrawAll(), 100e18);
        vm.stopPrank();
    }

    function test_rewardsAreCappedByReserve() external {
        GhostYieldVault small = new GhostYieldVault(token, APR, owner);
        token.mint(owner, 10e18);
        vm.startPrank(owner);
        token.approve(address(small), 10e18);
        small.fundRewards(10e18);
        vm.stopPrank();

        vm.startPrank(alice);
        token.approve(address(small), type(uint256).max);
        small.deposit(100_000e18); // would owe 12,000 per year
        vm.warp(vm.getBlockTimestamp() + YEAR);

        assertEq(small.pendingRewards(alice), 10e18);
        GhostYieldVault.VaultStats memory s = small.getVaultStats();
        assertEq(s.accruedRewards, 10e18);
        assertEq(s.unallocatedRewards, 0);
        assertEq(s.rewardsPerSecond, 0);
        assertEq(s.runwaySeconds, 0);

        vm.warp(vm.getBlockTimestamp() + YEAR); // reserve exhausted: nothing more accrues
        assertEq(small.pendingRewards(alice), 10e18);
        assertEq(small.withdrawAll(), 100_010e18);
        vm.stopPrank();
        assertEq(token.balanceOf(address(small)), 0);
    }

    function test_fundingIsNotRetroactive() external {
        GhostYieldVault small = new GhostYieldVault(token, APR, owner);
        vm.prank(alice);
        token.approve(address(small), type(uint256).max);
        vm.prank(alice);
        small.deposit(10_000e18);

        vm.warp(vm.getBlockTimestamp() + YEAR); // nothing funded: nothing accrues
        assertEq(small.pendingRewards(alice), 0);

        token.mint(owner, 5_000e18);
        vm.startPrank(owner);
        token.approve(address(small), 5_000e18);
        small.fundRewards(5_000e18);
        vm.stopPrank();
        assertEq(small.pendingRewards(alice), 0); // the unfunded year is not paid later

        vm.warp(vm.getBlockTimestamp() + YEAR);
        assertEq(small.pendingRewards(alice), 1_200e18);
    }

    function test_withdrawUnallocated_cannotTouchOwedRewards() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR); // 1,200 owed to alice

        uint256 unallocated = RESERVE - 1_200e18;
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                GhostYieldVault.InsufficientUnallocatedRewards.selector, unallocated + 1, unallocated
            )
        );
        vault.withdrawUnallocatedRewards(owner, unallocated + 1);

        vm.prank(owner);
        vault.withdrawUnallocatedRewards(owner, unallocated);
        assertEq(token.balanceOf(owner), unallocated);

        vm.prank(alice);
        assertEq(vault.withdrawAll(), 11_200e18); // alice is still paid in full
    }

    function test_vaultStats_areConsistent() external {
        _deposit(alice, 10_000e18);
        _deposit(bob, 5_000e18);
        vm.warp(vm.getBlockTimestamp() + 90 days);
        vault.compound(alice);
        vm.warp(vm.getBlockTimestamp() + 10 days);

        GhostYieldVault.VaultStats memory s = vault.getVaultStats();
        assertEq(s.assetBalance, s.totalPrincipal + s.rewardReserve);
        assertEq(s.unallocatedRewards, s.rewardReserve - s.accruedRewards);
        assertEq(s.accruedRewards, vault.pendingRewards(alice) + vault.pendingRewards(bob) + _dust(s));
        assertEq(s.aprBps, APR);
        assertEq(s.rewardsPerSecond, s.totalPrincipal * APR / (10_000 * YEAR));
        assertGt(s.runwaySeconds, 0);
        assertFalse(s.paused);
    }

    /// @dev Allocations round up and user rewards round down, so the vault may hold a few wei more
    ///      than the sum of individual claims. Never less.
    function _dust(GhostYieldVault.VaultStats memory s) internal view returns (uint256) {
        uint256 claims = vault.pendingRewards(alice) + vault.pendingRewards(bob);
        assertGe(s.accruedRewards, claims);
        uint256 dust = s.accruedRewards - claims;
        assertLe(dust, 4);
        return dust;
    }

    // ------------------------------------------------------------------ access control

    function test_onlyOwner_canAdminister() external {
        bytes memory unauthorized = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice);
        vm.startPrank(alice);
        vm.expectRevert(unauthorized);
        vault.setAprBps(1);
        vm.expectRevert(unauthorized);
        vault.pause();
        vm.expectRevert(unauthorized);
        vault.unpause();
        vm.expectRevert(unauthorized);
        vault.withdrawUnallocatedRewards(alice, 1);
        vm.stopPrank();
    }

    function test_ownershipTransferIsTwoStep() external {
        vm.prank(owner);
        vault.transferOwnership(bob);
        assertEq(vault.owner(), owner);
        assertEq(vault.pendingOwner(), bob);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.acceptOwnership();

        vm.prank(bob);
        vault.acceptOwnership();
        assertEq(vault.owner(), bob);
    }

    function test_anyoneCanFundRewards() external {
        vm.expectEmit(address(vault));
        emit RewardsFunded(bob, 50e18, RESERVE + 50e18);
        vm.prank(bob);
        vault.fundRewards(50e18);
        assertEq(vault.rewardReserve(), RESERVE + 50e18);
    }

    // ------------------------------------------------------------------ pause and emergency exit

    function test_pause_blocksDepositsAndCompounding_butNeverExits() external {
        _deposit(alice, 1_000e18);
        _deposit(bob, 1_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);
        vm.prank(owner);
        vault.pause();

        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.deposit(1e18);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.compound(alice);

        vm.prank(alice);
        vault.withdraw(100e18);
        vm.prank(alice);
        assertEq(vault.withdrawAll(), 1_020e18);
        vm.prank(bob);
        assertEq(vault.emergencyWithdraw(), 1_000e18);

        vm.prank(owner);
        vault.unpause();
        _deposit(alice, 1e18);
        assertEq(vault.stakedBalance(alice), 1e18);
    }

    function test_emergencyWithdraw_returnsPrincipalAndForfeitsRewards() external {
        _deposit(alice, 10_000e18);
        vm.warp(vm.getBlockTimestamp() + YEAR);
        vault.compound(bob); // accrue the index so alice's 1,200 is allocated
        uint256 unallocatedBefore = vault.getVaultStats().unallocatedRewards;

        vm.expectEmit(address(vault));
        emit EmergencyWithdrawn(alice, 10_000e18, 1_200e18);
        vm.prank(alice);
        uint256 paid = vault.emergencyWithdraw();

        assertEq(paid, 10_000e18);
        assertEq(token.balanceOf(alice), WALLET);
        assertEq(vault.getVaultStats().accruedRewards, 0);
        assertEq(vault.getVaultStats().unallocatedRewards, unallocatedBefore + 1_200e18);

        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.NothingToWithdraw.selector);
        vault.emergencyWithdraw();
    }

    // ------------------------------------------------------------------ reentrancy

    function test_reentrancyIsBlocked() external {
        ReentrantToken evil = new ReentrantToken();
        GhostYieldVault evilVault = new GhostYieldVault(evil, APR, owner);
        evil.mint(alice, 100e18);
        vm.startPrank(alice);
        evil.approve(address(evilVault), 100e18);
        evilVault.deposit(100e18);
        evil.arm(IVaultLike(address(evilVault)));
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        evilVault.withdraw(10e18);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ end-to-end round trip

    function testFuzz_depositWithdrawRoundTrip(uint256 amount, uint256 dt) external {
        amount = bound(amount, 1, WALLET);
        dt = bound(dt, 0, 5 * YEAR);
        _deposit(alice, amount);
        vm.warp(vm.getBlockTimestamp() + dt);

        uint256 expectedReward = _owed(amount, APR, dt);
        vm.prank(alice);
        uint256 paid = vault.withdrawAll();

        assertLe(paid, amount + expectedReward);
        assertGe(paid + 1, amount + expectedReward);
        assertGe(token.balanceOf(address(vault)), vault.totalPrincipal() + vault.rewardReserve());
    }
}
