import { expect } from "chai";
import { ethers } from "hardhat";
import { MilestoneClaiming, MockERC20 } from "../typechain-types";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import { MerkleTree } from "merkletreejs";
import keccak256 from "keccak256";

describe("MilestoneClaiming (TypeScript)", function () {
  let milestoneClaiming: MilestoneClaiming;
  let mockToken: MockERC20;
  let owner: SignerWithAddress;
  let adminWallet: SignerWithAddress;
  let user1: SignerWithAddress;
  let user2: SignerWithAddress;
  let nonOwner: SignerWithAddress;

  // Helper to create merkle leaf - MUST match contract's exact format
  // Contract uses: keccak256(bytes.concat(keccak256(abi.encode(address, milestoneId, amount))))
  function createLeaf(address: string, milestoneId: number, amount: bigint): Buffer {
    // Use AbiCoder to match Solidity's abi.encode (NOT encodePacked)
    const abiCoder = ethers.AbiCoder.defaultAbiCoder();
    const encoded = abiCoder.encode(
      ["address", "uint256", "uint256"],
      [address, milestoneId, amount]
    );
    
    // First hash: keccak256(abi.encode(...))
    const innerHash = ethers.keccak256(encoded);
    
    // Second hash: keccak256(bytes.concat(innerHash))
    const outerHash = ethers.keccak256(innerHash);
    
    return Buffer.from(outerHash.slice(2), "hex");
  }

  beforeEach(async function () {
    [owner, adminWallet, user1, user2, nonOwner] = await ethers.getSigners();

    // Deploy mock token
    const MockERC20Factory = await ethers.getContractFactory("MockERC20");
    mockToken = await MockERC20Factory.deploy("Test Token", "TEST");
    await mockToken.waitForDeployment();

    // Mint tokens to adminWallet (instead of transfer)
    const mintAmount = ethers.parseEther("100000");
    await mockToken.mint(adminWallet.address, mintAmount);

    // Deploy MilestoneClaiming contract
    const MilestoneClaimingFactory = await ethers.getContractFactory("MilestoneClaiming");
    milestoneClaiming = await MilestoneClaimingFactory.deploy(
      await mockToken.getAddress(),
      adminWallet.address
    );
    await milestoneClaiming.waitForDeployment();

    // IMPORTANT: Set a large approval once in beforeEach for all tests
    await mockToken
      .connect(adminWallet)
      .approve(await milestoneClaiming.getAddress(), ethers.parseEther("100000"));
  });

  it("constructor: reverts on zero addresses", async function () {
    const MilestoneClaimingFactory = await ethers.getContractFactory("MilestoneClaiming");
    
    await expect(
      MilestoneClaimingFactory.deploy(ethers.ZeroAddress, adminWallet.address)
    ).to.be.revertedWithCustomError(milestoneClaiming, "ZeroAddress");

    await expect(
      MilestoneClaimingFactory.deploy(await mockToken.getAddress(), ethers.ZeroAddress)
    ).to.be.revertedWithCustomError(milestoneClaiming, "ZeroAddress");
  });

  it("owner can set admin wallet; rejects zero or non-owner", async function () {
    // Owner can set
    await expect(milestoneClaiming.setAdminWallet(user1.address))
      .to.emit(milestoneClaiming, "AdminWalletUpdated")
      .withArgs(user1.address);
    
    expect(await milestoneClaiming.adminWallet()).to.equal(user1.address);

    // IMPORTANT: Restore original admin wallet for remaining tests!
    await milestoneClaiming.setAdminWallet(adminWallet.address);

    // Rejects zero address
    await expect(
      milestoneClaiming.setAdminWallet(ethers.ZeroAddress)
    ).to.be.revertedWithCustomError(milestoneClaiming, "ZeroAddress");

    // Non-owner cannot set - just check it reverts (Ownable error might vary)
    await expect(
      milestoneClaiming.connect(nonOwner).setAdminWallet(user2.address)
    ).to.be.reverted;
  });

  it("owner can set milestone merkle root; rejects zero or non-owner", async function () {
    const milestoneId = 1;
    const merkleRoot = ethers.keccak256(ethers.toUtf8Bytes("test root"));

    // Owner can set
    await expect(milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot))
      .to.emit(milestoneClaiming, "MerkleRootSet")
      .withArgs(milestoneId, merkleRoot);

    expect(await milestoneClaiming.milestoneMerkleRoots(milestoneId)).to.equal(merkleRoot);

    // Rejects zero root
    await expect(
      milestoneClaiming.setMilestoneMerkleRoot(milestoneId, ethers.ZeroHash)
    ).to.be.revertedWithCustomError(milestoneClaiming, "InvalidMerkleRoot");

    // Non-owner cannot set - just check it reverts
    await expect(
      milestoneClaiming.connect(nonOwner).setMilestoneMerkleRoot(milestoneId, merkleRoot)
    ).to.be.reverted;
  });

  it("successful claim flow and double-claim prevention", async function () {
    const milestoneId = 1;
    const amount = ethers.parseEther("100");

    // Create merkle tree
    const leaves = [createLeaf(user1.address, milestoneId, amount)];
    const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
    const merkleRoot = tree.getHexRoot();
    const proof = tree.getHexProof(leaves[0]);

    // Set merkle root
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);

    // Approval is already set in beforeEach - no need to set again!

    const initialBalance = await mockToken.balanceOf(user1.address);

    // User claims
    await expect(milestoneClaiming.connect(user1).claimMilestone(milestoneId, amount, proof))
      .to.emit(milestoneClaiming, "MilestoneClaimed")
      .withArgs(milestoneId, user1.address, amount);

    const finalBalance = await mockToken.balanceOf(user1.address);
    expect(finalBalance - initialBalance).to.equal(amount);
    expect(await milestoneClaiming.milestoneClaimed(milestoneId, user1.address)).to.be.true;

    // Double-claim should fail
    await expect(
      milestoneClaiming.connect(user1).claimMilestone(milestoneId, amount, proof)
    ).to.be.revertedWithCustomError(milestoneClaiming, "AlreadyClaimed");
  });

  it("reverts: milestone not set", async function () {
    const milestoneId = 999;
    const amount = ethers.parseEther("100");
    const proof: string[] = [];

    await expect(
      milestoneClaiming.connect(user1).claimMilestone(milestoneId, amount, proof)
    ).to.be.revertedWithCustomError(milestoneClaiming, "MilestoneNotSet");
  });

  it("reverts: zero amount", async function () {
    const milestoneId = 1;
    const merkleRoot = ethers.keccak256(ethers.toUtf8Bytes("test"));
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);

    await expect(
      milestoneClaiming.connect(user1).claimMilestone(milestoneId, 0, [])
    ).to.be.revertedWithCustomError(milestoneClaiming, "ZeroAmount");
  });

  it("reverts: invalid proof", async function () {
    const milestoneId = 1;
    const amount = ethers.parseEther("100");
    
    // Create merkle tree with TWO users (so empty proof is truly invalid)
    const leaves = [
      createLeaf(user1.address, milestoneId, amount),
      createLeaf(user2.address, milestoneId, ethers.parseEther("200"))
    ];
    const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
    const merkleRoot = tree.getHexRoot();
    
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);

    // Try to claim with empty proof (wrong)
    await expect(
      milestoneClaiming.connect(user1).claimMilestone(milestoneId, amount, [])
    ).to.be.revertedWithCustomError(milestoneClaiming, "InvalidMerkleProof");
  });

  it("verifyClaim view returns correct results", async function () {
    const milestoneId = 1;
    const amount = ethers.parseEther("100");
    
    const leaves = [createLeaf(user1.address, milestoneId, amount)];
    const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
    const merkleRoot = tree.getHexRoot();
    const proof = tree.getHexProof(leaves[0]);
    
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);

    // Valid proof should return true
    const isValid = await milestoneClaiming.verifyClaim(milestoneId, user1.address, amount, proof);
    expect(isValid).to.be.true;

    // Invalid amount should return false
    const isInvalid = await milestoneClaiming.verifyClaim(milestoneId, user1.address, ethers.parseEther("999"), proof);
    expect(isInvalid).to.be.false;
  });

  it("reverts on insufficient allowance from admin wallet", async function () {
    const milestoneId = 1;
    const amount = ethers.parseEther("100");
    
    const leaves = [createLeaf(user1.address, milestoneId, amount)];
    const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
    const merkleRoot = tree.getHexRoot();
    const proof = tree.getHexProof(leaves[0]);
    
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);

    // Remove approval to test the failure case
    await mockToken.connect(adminWallet).approve(await milestoneClaiming.getAddress(), 0);

    // Should fail due to no approval
    await expect(
      milestoneClaiming.connect(user1).claimMilestone(milestoneId, amount, proof)
    ).to.be.reverted;

    // IMPORTANT: Restore approval for remaining tests!
    await mockToken
      .connect(adminWallet)
      .approve(await milestoneClaiming.getAddress(), ethers.parseEther("10000000"));
  });

  it("getters: milestone root and claimed status", async function () {
    const milestoneId = 1;
    const merkleRoot = ethers.keccak256(ethers.toUtf8Bytes("test"));
    
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);
    
    expect(await milestoneClaiming.getMilestoneMerkleRoot(milestoneId)).to.equal(merkleRoot);
    expect(await milestoneClaiming.hasClaimed(milestoneId, user1.address)).to.be.false;
  });

  it("multiple users can claim from same milestone", async function () {
    const milestoneId = 1;
    const amount1 = ethers.parseEther("100");
    const amount2 = ethers.parseEther("200");

    // Create merkle tree with multiple users
    const leaves = [
      createLeaf(user1.address, milestoneId, amount1),
      createLeaf(user2.address, milestoneId, amount2)
    ];
    const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
    const merkleRoot = tree.getHexRoot();
    
    await milestoneClaiming.setMilestoneMerkleRoot(milestoneId, merkleRoot);

    // Approval is already set in beforeEach - no need to set again!

    // User1 claims
    const proof1 = tree.getHexProof(leaves[0]);
    await milestoneClaiming.connect(user1).claimMilestone(milestoneId, amount1, proof1);
    expect(await mockToken.balanceOf(user1.address)).to.equal(amount1);

    // User2 claims
    const proof2 = tree.getHexProof(leaves[1]);
    await milestoneClaiming.connect(user2).claimMilestone(milestoneId, amount2, proof2);
    expect(await mockToken.balanceOf(user2.address)).to.equal(amount2);
  });
});