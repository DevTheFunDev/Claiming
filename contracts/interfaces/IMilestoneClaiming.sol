// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IMilestoneClaiming {
    // ========= Events =========
    event AdminWalletUpdated(address indexed newAdminWallet);
    event MerkleRootSet(uint256 indexed milestoneId, bytes32 merkleRoot);
    event MilestoneClaimed(uint256 indexed milestoneId, address indexed user, uint256 amount);

    // ========= Errors =========
    error ZeroAddress();
    error ZeroAmount();
    error InvalidMerkleRoot();
    error InvalidMerkleProof();
    error AlreadyClaimed();
    error MilestoneNotSet();

    // ========= External View (public getters) =========
    function rewardToken() external view returns (IERC20);
    function adminWallet() external view returns (address);
    function milestoneMerkleRoots(uint256 milestoneId) external view returns (bytes32);
    function milestoneClaimed(uint256 milestoneId, address user) external view returns (bool);

    function hasClaimed(uint256 milestoneId, address user) external view returns (bool);
    function getMilestoneMerkleRoot(uint256 milestoneId) external view returns (bytes32);
    function verifyClaim(
        uint256 milestoneId,
        address user,
        uint256 amount,
        bytes32[] calldata merkleProof
    ) external view returns (bool valid);

    // ========= Admin =========
    function setAdminWallet(address _newAdminWallet) external;
    function setMilestoneMerkleRoot(uint256 milestoneId, bytes32 merkleRoot) external;

    // ========= User =========
    function claimMilestone(
        uint256 milestoneId,
        uint256 amount,
        bytes32[] calldata merkleProof
    ) external;
}
