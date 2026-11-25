// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @dev How a mock precompile answers. `Empty` is what an inactive QoreChain precompile does.
enum MockMode {
    Normal,
    Empty,
    Reverting,
    Short,
    Long
}

/// @notice Test double for pqcVerify, installed at 0x...0a01. It accepts only exact
/// (pubkey, signature, message) tuples a test approved, so the prefixed bytes are checked.
contract MockPqcVerify {
    MockMode public mode;
    mapping(bytes32 tuple => bool) public accepted;

    function setMode(MockMode next) external {
        mode = next;
    }

    function accept(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external {
        accepted[keccak256(abi.encode(pubkey, signature, message))] = true;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external view returns (bool) {
        _applyMode();
        return accepted[keccak256(abi.encode(pubkey, signature, message))];
    }

    function _applyMode() private view {
        MockMode m = mode;
        if (m == MockMode.Empty) {
            assembly {
                return(0, 0)
            }
        }
        if (m == MockMode.Reverting) revert("mock revert");
        if (m == MockMode.Short) {
            assembly {
                mstore(0, 1)
                return(0, 31)
            }
        }
        if (m == MockMode.Long) {
            assembly {
                mstore(0, 1)
                mstore(32, 1)
                return(0, 64)
            }
        }
    }
}

/// @notice Test double for pqcKeyStatus, installed at 0x...0a02.
contract MockPqcKeyStatus {
    struct Key {
        bool registered;
        uint8 algorithmId;
        bytes pubkey;
        bool possessionProven;
    }

    MockMode public mode;
    mapping(address account => Key) private _keys;

    function setMode(MockMode next) external {
        mode = next;
    }

    function setKey(address account, bool registered, uint8 algorithmId, bytes calldata pubkey, bool possessionProven) external {
        _keys[account] = Key(registered, algorithmId, pubkey, possessionProven);
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        MockMode m = mode;
        if (m == MockMode.Empty) {
            assembly {
                return(0, 0)
            }
        }
        if (m == MockMode.Reverting) revert("mock revert");
        if (m == MockMode.Short) {
            assembly {
                mstore(0, 1)
                return(0, 96)
            }
        }
        Key storage k = _keys[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }
}
