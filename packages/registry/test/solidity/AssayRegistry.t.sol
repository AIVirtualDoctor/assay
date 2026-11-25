// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {AssayRegistry} from "../../contracts/AssayRegistry.sol";
import {MockPqcKeyStatus, MockPqcVerify} from "../../contracts/mocks/MockPqcPrecompiles.sol";
import {MockTarget} from "../../contracts/mocks/MockTarget.sol";

address constant VERIFY_ADDR = 0x0000000000000000000000000000000000000a01;
address constant STATUS_ADDR = 0x0000000000000000000000000000000000000a02;
bytes constant PREFIX = "qorechain-msg-v1|qorechain-diana|";
uint256 constant SIG_BYTES = 4627;
uint256 constant KEY_BYTES = 2592;

function filled(bytes32 seed, uint256 length) pure returns (bytes memory out) {
    // Only the first word varies: enough to make values distinct, and cheap across long fuzz runs.
    out = new bytes(length);
    if (length >= 32) {
        assembly {
            mstore(add(out, 32), seed)
        }
    }
}

/// @dev Drives the registry with valid and invalid actions and keeps a ghost model.
contract RegistryHandler is Test {
    AssayRegistry public immutable registry;
    MockPqcVerify public immutable verifyMock;
    address public immutable verifier;
    address[] public publishers;
    address[] public targets;

    mapping(address => uint256) public ghostNonce;
    mapping(address => mapping(address => bool)) public ghostSigned;
    mapping(address => mapping(address => bool)) public ghostRevoked;
    mapping(address => mapping(address => bytes32)) public ghostSource;
    uint256 public forgeriesAccepted;
    uint256 public validActions;

    constructor(AssayRegistry r, MockPqcVerify v, address verifier_, address[] memory pubs, address[] memory ts) {
        registry = r;
        verifyMock = v;
        verifier = verifier_;
        publishers = pubs;
        targets = ts;
    }

    function publisherCount() external view returns (uint256) {
        return publishers.length;
    }

    function targetCount() external view returns (uint256) {
        return targets.length;
    }

    function keyOf(address who) public pure returns (bytes memory) {
        return filled(keccak256(abi.encode("key", who)), KEY_BYTES);
    }

    function _sign(address who, bytes32 digest) private returns (bytes memory sig) {
        sig = filled(keccak256(abi.encode("sig", who, digest)), SIG_BYTES);
        verifyMock.accept(keyOf(who), sig, bytes.concat(PREFIX, digest));
    }

    function attest(uint256 pSeed, uint256 tSeed, bytes32 source, uint8 matchRaw) external {
        address p = publishers[pSeed % publishers.length];
        address t = targets[tSeed % targets.length];
        if (source == bytes32(0)) source = bytes32(uint256(1));
        uint8 m = (matchRaw % 2) + 1;
        uint256 deadline = block.timestamp + 1;
        uint256 nonce = registry.nonces(p);
        bytes memory sig = _sign(p, registry.hashAttest(t, t.codehash, source, m, p, nonce, deadline));
        vm.prank(verifier);
        registry.attest(t, source, m, p, deadline, sig);
        ghostNonce[p] = nonce + 1;
        ghostSigned[t][p] = true;
        ghostRevoked[t][p] = false;
        ghostSource[t][p] = source;
        validActions++;
    }

    function revoke(uint256 pSeed, uint256 tSeed) external {
        address p = publishers[pSeed % publishers.length];
        address t = targets[tSeed % targets.length];
        if (!ghostSigned[t][p] || ghostRevoked[t][p]) return;
        uint256 deadline = block.timestamp + 1;
        uint256 nonce = registry.nonces(p);
        bytes memory sig = _sign(p, registry.hashRevoke(t, p, nonce, deadline));
        registry.revoke(t, p, deadline, sig);
        ghostNonce[p] = nonce + 1;
        ghostRevoked[t][p] = true;
        validActions++;
    }

    /// @dev Every forged call must revert. A success is recorded and fails the invariant.
    function forgeAttest(uint256 pSeed, uint256 tSeed, bytes32 source, bytes32 sigSeed) external {
        address p = publishers[pSeed % publishers.length];
        address t = targets[tSeed % targets.length];
        if (source == bytes32(0)) source = bytes32(uint256(1));
        bytes memory junk = filled(sigSeed, SIG_BYTES);
        vm.prank(verifier);
        try registry.attest(t, source, 2, p, block.timestamp + 1, junk) {
            forgeriesAccepted++;
        } catch {}
    }

    function forgeRevoke(uint256 pSeed, uint256 tSeed, bytes32 sigSeed) external {
        address p = publishers[pSeed % publishers.length];
        address t = targets[tSeed % targets.length];
        bytes memory junk = filled(sigSeed, SIG_BYTES);
        try registry.revoke(t, p, block.timestamp + 1, junk) {
            forgeriesAccepted++;
        } catch {}
    }

    function replayAttest(uint256 pSeed, uint256 tSeed, bytes32 source) external {
        address p = publishers[pSeed % publishers.length];
        address t = targets[tSeed % targets.length];
        uint256 nonce = registry.nonces(p);
        if (nonce == 0) return;
        if (source == bytes32(0)) source = bytes32(uint256(1));
        uint256 deadline = block.timestamp + 1;
        bytes memory sig = _sign(p, registry.hashAttest(t, t.codehash, source, 2, p, nonce - 1, deadline));
        vm.prank(verifier);
        try registry.attest(t, source, 2, p, deadline, sig) {
            forgeriesAccepted++;
        } catch {}
    }

    function strangerAttest(address caller, uint256 pSeed, uint256 tSeed, bytes32 source) external {
        vm.assume(caller != verifier);
        address p = publishers[pSeed % publishers.length];
        address t = targets[tSeed % targets.length];
        if (source == bytes32(0)) source = bytes32(uint256(1));
        uint256 deadline = block.timestamp + 1;
        bytes memory sig = _sign(p, registry.hashAttest(t, t.codehash, source, 2, p, registry.nonces(p), deadline));
        vm.prank(caller);
        try registry.attest(t, source, 2, p, deadline, sig) {
            forgeriesAccepted++;
        } catch {}
    }
}

contract AssayRegistryFuzzTest is Test {
    AssayRegistry internal registry;
    MockPqcVerify internal verifyMock;
    MockPqcKeyStatus internal statusMock;
    MockTarget internal target;
    address internal constant OWNER = address(0xA11CE);
    address internal constant VERIFIER = address(0xBEEF);
    address internal constant PUBLISHER = address(0xCAFE);

    function setUp() public {
        vm.etch(VERIFY_ADDR, address(new MockPqcVerify()).code);
        vm.etch(STATUS_ADDR, address(new MockPqcKeyStatus()).code);
        verifyMock = MockPqcVerify(VERIFY_ADDR);
        statusMock = MockPqcKeyStatus(STATUS_ADDR);
        registry = new AssayRegistry(OWNER, VERIFIER);
        target = new MockTarget();
        statusMock.setKey(PUBLISHER, true, 1, _key(PUBLISHER), true);
    }

    function _key(address who) internal pure returns (bytes memory) {
        return filled(keccak256(abi.encode("key", who)), KEY_BYTES);
    }

    function _signed(bytes32 digest) internal returns (bytes memory sig) {
        sig = filled(keccak256(abi.encode("sig", digest)), SIG_BYTES);
        verifyMock.accept(_key(PUBLISHER), sig, bytes.concat(PREFIX, digest));
    }

    function testFuzz_ValidAttestationRecordsEveryField(bytes32 source, bool exact, uint32 ttl) public {
        vm.assume(source != bytes32(0));
        uint8 m = exact ? 2 : 1;
        uint256 deadline = block.timestamp + ttl;
        bytes memory sig = _signed(registry.hashAttest(address(target), address(target).codehash, source, m, PUBLISHER, 0, deadline));
        vm.prank(VERIFIER);
        registry.attest(address(target), source, m, PUBLISHER, deadline, sig);
        AssayRegistry.Attestation memory a = registry.getAttestation(address(target), PUBLISHER);
        assertEq(a.sourceHash, source);
        assertEq(a.matchType, m);
        assertEq(a.runtimeCodeHash, address(target).codehash);
        assertEq(a.publisherKeyHash, keccak256(_key(PUBLISHER)));
        assertEq(registry.nonces(PUBLISHER), 1);
        assertTrue(registry.isAttested(address(target), PUBLISHER));
    }

    function testFuzz_AnyUnapprovedSignatureReverts(bytes32 source, bytes32 sigSeed) public {
        vm.assume(source != bytes32(0));
        bytes memory junk = filled(sigSeed, SIG_BYTES);
        vm.prank(VERIFIER);
        vm.expectRevert(AssayRegistry.InvalidSignature.selector);
        registry.attest(address(target), source, 2, PUBLISHER, block.timestamp, junk);
    }

    function testFuzz_WrongLengthSignatureReverts(uint16 length) public {
        vm.assume(length != SIG_BYTES);
        bytes memory junk = new bytes(length);
        vm.prank(VERIFIER);
        vm.expectRevert(abi.encodeWithSelector(AssayRegistry.BadSignatureLength.selector, uint256(length)));
        registry.attest(address(target), bytes32(uint256(1)), 2, PUBLISHER, block.timestamp, junk);
    }

    function testFuzz_NonVerifierReverts(address caller, bytes32 source) public {
        vm.assume(caller != VERIFIER);
        vm.assume(source != bytes32(0));
        bytes memory sig = _signed(registry.hashAttest(address(target), address(target).codehash, source, 2, PUBLISHER, 0, block.timestamp));
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(AssayRegistry.NotVerifier.selector, caller));
        registry.attest(address(target), source, 2, PUBLISHER, block.timestamp, sig);
    }

    function testFuzz_ExpiredDeadlineReverts(uint32 late) public {
        vm.assume(late > 0);
        uint256 deadline = block.timestamp;
        bytes memory sig = _signed(registry.hashAttest(address(target), address(target).codehash, bytes32(uint256(1)), 2, PUBLISHER, 0, deadline));
        vm.warp(block.timestamp + uint256(late));
        vm.prank(VERIFIER);
        vm.expectRevert(abi.encodeWithSelector(AssayRegistry.Expired.selector, deadline));
        registry.attest(address(target), bytes32(uint256(1)), 2, PUBLISHER, deadline, sig);
    }

    function testFuzz_InvalidMatchTypeReverts(uint8 m) public {
        vm.assume(m != 1 && m != 2);
        vm.prank(VERIFIER);
        vm.expectRevert(abi.encodeWithSelector(AssayRegistry.InvalidMatchType.selector, m));
        registry.attest(address(target), bytes32(uint256(1)), m, PUBLISHER, block.timestamp, new bytes(SIG_BYTES));
    }

    function testFuzz_DigestBindsEveryField(bytes32 a, bytes32 b, uint256 n, uint256 d) public view {
        vm.assume(a != b);
        vm.assume(n < type(uint256).max && d < type(uint256).max);
        address t = address(target);
        bytes32 base = registry.hashAttest(t, a, b, 2, PUBLISHER, n, d);
        assertTrue(base != registry.hashAttest(t, b, a, 2, PUBLISHER, n, d));
        assertTrue(base != registry.hashAttest(t, a, b, 1, PUBLISHER, n, d));
        assertTrue(base != registry.hashAttest(t, a, b, 2, OWNER, n, d));
        assertTrue(base != registry.hashAttest(t, a, b, 2, PUBLISHER, n + 1, d));
        assertTrue(base != registry.hashAttest(t, a, b, 2, PUBLISHER, n, d + 1));
        assertTrue(base != registry.hashAttest(OWNER, a, b, 2, PUBLISHER, n, d));
    }
}

contract AssayRegistryInvariantTest is Test {
    AssayRegistry internal registry;
    RegistryHandler internal handler;

    function setUp() public {
        vm.etch(VERIFY_ADDR, address(new MockPqcVerify()).code);
        vm.etch(STATUS_ADDR, address(new MockPqcKeyStatus()).code);
        MockPqcKeyStatus statusMock = MockPqcKeyStatus(STATUS_ADDR);

        address verifier = address(0xBEEF);
        registry = new AssayRegistry(address(0xA11CE), verifier);

        address[] memory pubs = new address[](3);
        pubs[0] = address(0x1001);
        pubs[1] = address(0x1002);
        pubs[2] = address(0x1003);
        address[] memory ts = new address[](2);
        ts[0] = address(new MockTarget());
        ts[1] = address(new MockTarget());

        handler = new RegistryHandler(registry, MockPqcVerify(VERIFY_ADDR), verifier, pubs, ts);
        for (uint256 i = 0; i < pubs.length; i++) statusMock.setKey(pubs[i], true, 1, handler.keyOf(pubs[i]), true);
        targetContract(address(handler));
    }

    function invariant_NoForgeryIsEverAccepted() public view {
        assertEq(handler.forgeriesAccepted(), 0);
    }

    function invariant_NoncesMatchSuccessfulActions() public view {
        uint256 total;
        for (uint256 i = 0; i < handler.publisherCount(); i++) {
            address p = handler.publishers(i);
            assertEq(registry.nonces(p), handler.ghostNonce(p));
            total += registry.nonces(p);
        }
        assertEq(total, handler.validActions());
    }

    function invariant_StateMatchesSignedHistory() public view {
        for (uint256 i = 0; i < handler.publisherCount(); i++) {
            address p = handler.publishers(i);
            for (uint256 j = 0; j < handler.targetCount(); j++) {
                address t = handler.targets(j);
                AssayRegistry.Attestation memory a = registry.getAttestation(t, p);
                if (!handler.ghostSigned(t, p)) {
                    assertEq(a.publisher, address(0));
                    assertEq(uint256(registry.statusOf(t, p)), uint256(AssayRegistry.Status.None));
                    continue;
                }
                assertEq(a.publisher, p);
                assertEq(a.sourceHash, handler.ghostSource(t, p));
                assertEq(a.revoked, handler.ghostRevoked(t, p));
                assertEq(a.publisherKeyHash, keccak256(handler.keyOf(p)));
                assertEq(a.runtimeCodeHash, t.codehash);
                assertTrue(a.matchType == 1 || a.matchType == 2);
                assertEq(registry.isAttested(t, p), !handler.ghostRevoked(t, p));
            }
        }
    }

    function invariant_PublisherListHasNoDuplicates() public view {
        for (uint256 j = 0; j < handler.targetCount(); j++) {
            address t = handler.targets(j);
            uint256 n = registry.publisherCount(t);
            assertLe(n, handler.publisherCount());
            for (uint256 a = 0; a < n; a++) {
                for (uint256 b = a + 1; b < n; b++) assertTrue(registry.publisherAt(t, a) != registry.publisherAt(t, b));
            }
        }
    }
}
