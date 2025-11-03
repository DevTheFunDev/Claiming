// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./interfaces/IMilestoneClaiming.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";


/**
 * @title MilestoneClaiming
 * @notice Allows users to claim ERC20 tokens for completed milestones using Merkle proofs
 * @dev Tokens are transferred from owner via safeTransferFrom, no tokens stored in contract
 */
contract MilestoneClaiming is IMilestoneClaiming, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ============ State Variables ============

    /// @notice The ERC20 token being distributed
    IERC20 public immutable rewardToken;

    /// @notice The ERC20 token being distributed
    address public adminWallet;

    /// @notice Merkle root for each milestone: milestoneId => merkleRoot
    mapping(uint256 => bytes32) public milestoneMerkleRoots;

    /// @notice Tracks if a milestone has been claimed: milestoneId => user => claimed
    mapping(uint256 => mapping(address => bool)) public milestoneClaimed;

    // ============ Constructor ============

    /**
     * @notice Initialize the contract with the reward token
     * @param _rewardToken Address of the ERC20 token to distribute
     */
    constructor(address _rewardToken, address _adminWallet) {
        if (_rewardToken == address(0) || _adminWallet == address(0)) revert ZeroAddress();
        rewardToken = IERC20(_rewardToken);
        adminWallet = _adminWallet;
    }

    // ============ Admin Functions ============

    /**
     * @notice Update the admin wallet that supplies tokens
     * @param _newAdminWallet New admin wallet address
     */
    function setAdminWallet(address _newAdminWallet) external onlyOwner {
        if (_newAdminWallet == address(0)) revert ZeroAddress();
        adminWallet = _newAdminWallet;
        emit AdminWalletUpdated(_newAdminWallet);
    }

    /**
     * @notice Set the Merkle root for a milestone
     * @param milestoneId The milestone identifier
     * @param merkleRoot The Merkle root containing all valid (user, amount) pairs
     */
    function setMilestoneMerkleRoot(
        uint256 milestoneId,
        bytes32 merkleRoot
    ) external onlyOwner {
        if (merkleRoot == bytes32(0)) revert InvalidMerkleRoot();

        milestoneMerkleRoots[milestoneId] = merkleRoot;

        emit MerkleRootSet(milestoneId, merkleRoot);
    }

    // ============ User Functions ============

    /**
     * @notice Claim tokens for a milestone with Merkle proof
     * @param milestoneId The milestone ID to claim
     * @param amount The amount of tokens earned
     * @param merkleProof The Merkle proof verifying the claim
     */
    function claimMilestone(
        uint256 milestoneId,
        uint256 amount,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        // Check if milestone is set
        if (milestoneMerkleRoots[milestoneId] == bytes32(0)) {
            revert MilestoneNotSet();
        }

        // Check if already claimed
        if (milestoneClaimed[milestoneId][msg.sender]) {
            revert AlreadyClaimed();
        }

        // Verify amount is non-zero
        if (amount == 0) revert ZeroAmount();

        // Verify Merkle proof
        bytes32 leaf = keccak256(
            bytes.concat(keccak256(abi.encode(msg.sender, milestoneId, amount)))
        );
        
        if (!MerkleProof.verify(merkleProof, milestoneMerkleRoots[milestoneId], leaf)) {
            revert InvalidMerkleProof();
        }

        // Mark as claimed
        milestoneClaimed[milestoneId][msg.sender] = true;

        // Transfer tokens from owner to user using safeTransferFrom
        rewardToken.safeTransferFrom(adminWallet, msg.sender, amount);

        emit MilestoneClaimed(milestoneId, msg.sender, amount);
    }

    // ============ View Functions ============

    /**
     * @notice Check if a milestone has been claimed by a user
     * @param milestoneId The milestone ID
     * @param user The user address
     * @return claimed True if already claimed, false otherwise
     */
    function hasClaimed(
        uint256 milestoneId,
        address user
    ) external view returns (bool claimed) {
        return milestoneClaimed[milestoneId][user];
    }

    /**
     * @notice Get the Merkle root for a milestone
     * @param milestoneId The milestone ID
     * @return merkleRoot The Merkle root for this milestone
     */
    function getMilestoneMerkleRoot(
        uint256 milestoneId
    ) external view returns (bytes32 merkleRoot) {
        return milestoneMerkleRoots[milestoneId];
    }

    /**
     * @notice Verify a claim without executing it
     * @param milestoneId The milestone ID
     * @param user The user address
     * @param amount The claimed amount
     * @param merkleProof The Merkle proof
     * @return valid True if the proof is valid
     */
    function verifyClaim(
        uint256 milestoneId,
        address user,
        uint256 amount,
        bytes32[] calldata merkleProof
    ) external view returns (bool valid) {
        if (milestoneMerkleRoots[milestoneId] == bytes32(0)) {
            return false;
        }

        bytes32 leaf = keccak256(
            bytes.concat(keccak256(abi.encode(user, milestoneId, amount)))
        );
        
        return MerkleProof.verify(merkleProof, milestoneMerkleRoots[milestoneId], leaf);
    }
}
