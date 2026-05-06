// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {GhostYieldVault} from "../src/GhostYieldVault.sol";

contract GhostYieldVaultTest is Test {
    MockUSDC internal token;
    GhostYieldVault internal vault;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    uint256 internal constant ONE_TOKEN = 1e18;
    uint256 internal constant INITIAL_MINT = 1_000e18;
    uint256 internal constant REWARD_RATE = 1e15; // 0.1% / second

    function setUp() external {
        token = new MockUSDC();
        vault = new GhostYieldVault(address(token), REWARD_RATE);

        token.mint(alice, INITIAL_MINT);
        token.mint(bob, INITIAL_MINT);
        token.mint(address(vault), INITIAL_MINT);

        vm.prank(alice);
        token.approve(address(vault), type(uint256).max);

        vm.prank(bob);
        token.approve(address(vault), type(uint256).max);
    }

    function testDepositTracksStakeAndTimestamp() external {
        vm.prank(alice);
        vault.deposit(100 * ONE_TOKEN);

        assertEq(vault.stakedBalance(alice), 100 * ONE_TOKEN);
        assertEq(vault.lastUpdate(alice), block.timestamp);
    }

    function testPendingYieldIncreasesWithTime() external {
        vm.startPrank(alice);
        vault.deposit(100 * ONE_TOKEN);
        vm.warp(block.timestamp + 100);

        uint256 pending = vault.pendingYield(alice);
        uint256 expected = ((100 * ONE_TOKEN) * REWARD_RATE * 100) / 1e18;
        assertEq(pending, expected);
        vm.stopPrank();
    }

    function testDepositCompoundsBeforeAddingNewPrincipal() external {
        vm.startPrank(alice);
        vault.deposit(100 * ONE_TOKEN);
        vm.warp(block.timestamp + 100);
        vault.deposit(50 * ONE_TOKEN);

        uint256 accrued = ((100 * ONE_TOKEN) * REWARD_RATE * 100) / 1e18;
        assertEq(vault.stakedBalance(alice), 100 * ONE_TOKEN + accrued + 50 * ONE_TOKEN);
        vm.stopPrank();
    }

    function testCompoundCompoundsAndResetsTimestamp() external {
        vm.startPrank(alice);
        vault.deposit(100 * ONE_TOKEN);
        vm.warp(block.timestamp + 100);

        uint256 reward = vault.compound(alice);
        uint256 expected = ((100 * ONE_TOKEN) * REWARD_RATE * 100) / 1e18;

        assertEq(reward, expected);
        assertEq(vault.stakedBalance(alice), 100 * ONE_TOKEN + expected);
        assertEq(vault.lastUpdate(alice), block.timestamp);
        vm.stopPrank();
    }

    function testFrequentCompoundingProducesMoreThanSingleCompound() external {
        vm.prank(alice);
        vault.deposit(100 * ONE_TOKEN);

        vm.warp(block.timestamp + 50);
        vault.compound(alice);

        vm.warp(block.timestamp + 50);
        vault.compound(alice);
        uint256 frequentCompoundBalance = vault.stakedBalance(alice);

        vm.prank(bob);
        vault.deposit(100 * ONE_TOKEN);
        vm.warp(block.timestamp + 100);
        vault.compound(bob);
        uint256 singleCompoundBalance = vault.stakedBalance(bob);

        assertGt(frequentCompoundBalance, singleCompoundBalance);
    }

    function testWithdrawReturnsPrincipalPlusYield() external {
        vm.startPrank(alice);
        vault.deposit(100 * ONE_TOKEN);
        vm.warp(block.timestamp + 100);

        uint256 expectedReward = ((100 * ONE_TOKEN) * REWARD_RATE * 100) / 1e18;
        uint256 withdrawAmount = 100 * ONE_TOKEN + expectedReward;
        uint256 beforeBalance = token.balanceOf(alice);

        vault.withdraw(withdrawAmount);

        assertEq(vault.stakedBalance(alice), 0);
        assertEq(token.balanceOf(alice), beforeBalance + withdrawAmount);
        vm.stopPrank();
    }

    function testWithdrawRevertsWhenAmountExceedsCompoundedBalance() external {
        vm.prank(alice);
        vault.deposit(100 * ONE_TOKEN);

        vm.warp(block.timestamp + 10);
        uint256 maxWithdraw = vault.stakedBalance(alice) + vault.pendingYield(alice);

        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.InsufficientBalance.selector);
        vault.withdraw(maxWithdraw + 1);
    }

    function testDepositRevertsOnZeroAmount() external {
        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.ZeroAmount.selector);
        vault.deposit(0);
    }

    function testWithdrawRevertsOnZeroAmount() external {
        vm.prank(alice);
        vm.expectRevert(GhostYieldVault.ZeroAmount.selector);
        vault.withdraw(0);
    }
}
